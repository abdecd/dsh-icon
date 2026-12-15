import { createUserMessage } from "@deepseek-ai/dsh-llm";
//#region src/continuation/request.ts
/** Wire contract and strict payload validation for the dsh-icon continuation RPC. */
/** Authenticated Connection RPC channel owned by this plugin. */
const CONTINUATION_CHANNEL = "/dsh-icon";
const REQUEST_KEYS = [
	"sessionId",
	"requestId",
	"endingSeq"
];
function isRecord(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
/**
* Validate exactly `{ sessionId, requestId, endingSeq }`: a plain object with
* no unknown or missing fields, non-empty string ids, and a non-negative safe
* integer ending seq.
* @param payload - decoded Connection RPC payload, untrusted.
* @returns the validated request, or undefined when the payload is malformed.
*/
function parseContinueInterruptedRequest(payload) {
	if (!isRecord(payload)) return void 0;
	if (Object.keys(payload).length !== REQUEST_KEYS.length || !REQUEST_KEYS.every((key) => Object.hasOwn(payload, key))) return;
	const { sessionId, requestId, endingSeq } = payload;
	if (typeof sessionId !== "string" || sessionId.length === 0) return void 0;
	if (typeof requestId !== "string" || requestId.length === 0) return void 0;
	if (typeof endingSeq !== "number" || !Number.isSafeInteger(endingSeq) || endingSeq < 0) return void 0;
	return {
		sessionId,
		requestId,
		endingSeq
	};
}
//#endregion
//#region src/continuation/continuation.ts
function failure(code, message) {
	return {
		ok: false,
		error: {
			code,
			message,
			details: {}
		}
	};
}
function isOwner(peer) {
	return peer.principal.kind === "owner";
}
/** The native prompt records a principal only for callers other than the owner. */
function principalOfPeer(peer) {
	return peer.principal.kind === "owner" ? void 0 : peer.principal;
}
/**
* Build the native empty-retry message source: `kind: 'retry'` with the
* caller-minted requestId as `rpcId`, plus `principal` only for a non-owner
* caller (owner calls omit it, matching `SessionController.prompt`).
*/
function buildRetrySource(requestId, principal) {
	const source = {
		kind: "retry",
		rpcId: requestId
	};
	if (principal === void 0 || principal.kind === "owner") return source;
	return {
		...source,
		principal
	};
}
function receiptOfMessage(message) {
	const source = message.source;
	if (typeof source.rpcId !== "string") return void 0;
	if (source.kind === "retry") return {
		rpcId: source.rpcId,
		kind: "retry"
	};
	if (source.kind === "user") return {
		rpcId: source.rpcId,
		kind: "other"
	};
}
function recordReceipts(receipts, messages) {
	for (const message of messages) {
		const receipt = receiptOfMessage(message);
		if (receipt === void 0) continue;
		if (receipt.kind === "retry" || !receipts.has(receipt.rpcId)) receipts.set(receipt.rpcId, receipt.kind);
	}
}
/**
* Create the Connection RPC handler for `/dsh-icon`.
* @param deps - Host context, registered projection handle, and native message factory.
* @returns handler accepting only owner `continueInterrupted` calls.
*/
function createContinuationHandler(deps) {
	const { ctx, projection } = deps;
	const lanes = /* @__PURE__ */ new Map();
	const receiptCache = /* @__PURE__ */ new WeakMap();
	function archived(sessionId) {
		try {
			return ctx.workspaceRegistry?.archivedSessionIds?.includes(sessionId) === true;
		} catch {
			return true;
		}
	}
	function sessions() {
		return ctx.sessions;
	}
	function isEligibleLiveAgent(agent, sessionId) {
		const session = agent.session;
		if (agent.id !== sessionId || session.id !== sessionId || session.header.id !== sessionId) return false;
		if (session.header.origin === "subagent") return false;
		if (ctx.agents.get(sessionId) !== agent) return false;
		if (sessions().get(sessionId) !== session) return false;
		return !archived(sessionId);
	}
	function receiptKindOf(agent, requestId) {
		const session = agent.session;
		let cache = receiptCache.get(session);
		if (cache === void 0) {
			cache = {
				offset: 0,
				receipts: /* @__PURE__ */ new Map()
			};
			receiptCache.set(session, cache);
		}
		if (cache.offset !== session.seq && typeof session.snapshotEvents === "function") {
			for (const event of session.snapshotEvents(cache.offset)) {
				if (event.seq < session.inheritedEventCount) continue;
				if (event.type === "user/message") recordReceipts(cache.receipts, [event.data]);
				else if (event.type === "agent/inbox/spliced") recordReceipts(cache.receipts, event.data.inserted);
			}
			cache.offset = session.seq;
		}
		const logged = cache.receipts.get(requestId);
		let queued;
		for (const message of [...agent.inbox.nextTurn, ...agent.inbox.nextStep]) {
			const receipt = receiptOfMessage(message);
			if (receipt?.rpcId !== requestId) continue;
			if (receipt.kind === "retry") return "retry";
			queued ??= receipt.kind;
		}
		return logged === "retry" ? "retry" : queued ?? logged;
	}
	function hasPendingInput(agent) {
		return agent.inbox.nextTurn.length > 0 || agent.inbox.nextStep.some((message) => message.source.kind === "user" || message.source.kind === "retry");
	}
	/** Whether another in-flight continuation already owns a pending retry slot. */
	function hasCompetingContinuation(agent, requestId) {
		for (const message of [...agent.inbox.nextTurn, ...agent.inbox.nextStep]) {
			const receipt = receiptOfMessage(message);
			if (receipt?.kind === "retry" && receipt.rpcId !== requestId) return true;
		}
		return false;
	}
	function acceptWhileIdle(agent, request, principal) {
		if (!isEligibleLiveAgent(agent, request.sessionId)) return false;
		const receipt = receiptKindOf(agent, request.requestId);
		if (receipt === "retry") return true;
		if (receipt === "other") return false;
		const state = projection.stateOf(agent.session);
		if (!state.admitted || state.ending === null || state.ending !== request.endingSeq) return false;
		if (hasCompetingContinuation(agent, request.requestId)) return false;
		const retry = deps.createUserMessage({
			content: [],
			source: buildRetrySource(request.requestId, principal)
		});
		if (hasPendingInput(agent)) agent.steer(retry);
		else agent.followup(retry);
		return true;
	}
	async function continueInterrupted(request, principal, signal) {
		const sessionId = request.sessionId;
		if (archived(sessionId)) return false;
		let resolved;
		try {
			resolved = await ctx.sessionController.resolveAgent(sessionId);
		} catch {
			return false;
		}
		if (signal.aborted || "error" in resolved) return false;
		const agent = resolved.agent;
		if (!isEligibleLiveAgent(agent, sessionId)) return false;
		try {
			return await agent.runMaintenance(async () => acceptWhileIdle(agent, request, principal));
		} catch {
			return false;
		}
	}
	function serialize(sessionId, task) {
		const run = (lanes.get(sessionId) ?? Promise.resolve()).then(task);
		const settled = run.then(() => void 0, () => void 0);
		lanes.set(sessionId, settled);
		settled.then(() => {
			if (lanes.get(sessionId) === settled) lanes.delete(sessionId);
		});
		return run;
	}
	return async (endpoint, payload, signal, peer) => {
		if (!isOwner(peer)) return failure("dsh-icon/forbidden", "dsh-icon requests require owner access.");
		if (endpoint !== "continueInterrupted") return failure("gateway/bad-request", `unknown dsh-icon method ${JSON.stringify(endpoint)}`);
		const request = parseContinueInterruptedRequest(payload);
		if (request === void 0) return failure("gateway/bad-request", "continueInterrupted expects exactly { sessionId, requestId, endingSeq } with non-empty string ids and a non-negative integer endingSeq.");
		if (signal.aborted) return failure("gateway/cancelled", "continueInterrupted was cancelled.");
		const principal = principalOfPeer(peer);
		try {
			return {
				ok: true,
				value: { accepted: await serialize(request.sessionId, () => continueInterrupted(request, principal, signal)) }
			};
		} catch {
			return {
				ok: true,
				value: { accepted: false }
			};
		}
	};
}
//#endregion
//#region src/continuation/projection.ts
/** Projection key owned by this plugin. */
const INTERRUPTED_CONTINUATION_KEY = "dshIconInterruptedContinuation";
const EMPTY = Object.freeze({
	admitted: false,
	ending: null
});
function isNonNegativeSafeInteger(value) {
	return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
/**
* Whether a surface-appended user message represents admitted human work.
* Mirrors the native `conversationContinuation` fold: an ordinary user message
* needs non-empty content, while an empty `retry` message is itself admitted.
*/
function isAdmittedUserWork(message) {
	const source = message.source;
	return source.kind === "user" && message.content.length > 0 || source.kind === "retry" && message.content.length === 0;
}
/**
* Whether a turn settlement is an interruption that may be continued.
* Only `aborted` and `interrupted` qualify; `max-tokens` and every other
* settlement (completed, error, blocked, forked, plugin-defined) do not.
*/
function isInterruptedEnd(reason) {
	return reason.kind === "aborted" || reason.kind === "interrupted";
}
function parseState(value) {
	if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("dshIconInterruptedContinuation state must be an object");
	const record = value;
	if (Object.keys(record).length !== 2 || !Object.hasOwn(record, "admitted") || !Object.hasOwn(record, "ending")) throw new Error("dshIconInterruptedContinuation state must contain exactly admitted and ending");
	if (typeof record.admitted !== "boolean") throw new Error("dshIconInterruptedContinuation.admitted must be a boolean");
	if (record.ending !== null && !isNonNegativeSafeInteger(record.ending)) throw new Error("dshIconInterruptedContinuation.ending must be a non-negative safe integer or null");
	if (record.ending !== null && !record.admitted) throw new Error("dshIconInterruptedContinuation cannot hold an ending without admitted work");
	return {
		admitted: record.admitted,
		ending: record.ending
	};
}
function parseWire(value) {
	if (value === null || isNonNegativeSafeInteger(value)) return value;
	throw new Error("dshIconInterruptedContinuation wire value must be a non-negative safe integer or null");
}
/**
* Independent projection over the complete Session log.
*
* `turn/start` resets the turn; the first surface-appended admitted user work
* marks the turn; a qualifying `turn/end` records its own seq only when that
* work exists. A later non-interrupted settlement clears it.
*/
const interruptedContinuationProjection = {
	key: INTERRUPTED_CONTINUATION_KEY,
	stateVersion: 1,
	stateSchema: { parse: parseState },
	init: () => EMPTY,
	apply: (state, event) => {
		switch (event.type) {
			case "turn/start": return state === EMPTY ? state : EMPTY;
			case "user/message":
				if (state.admitted || event.surfaceOp !== "append" || !isAdmittedUserWork(event.data)) return state;
				return {
					admitted: true,
					ending: null
				};
			case "turn/end":
				if (isInterruptedEnd(event.data.reason) && state.admitted) return state.ending === event.seq ? state : {
					admitted: true,
					ending: event.seq
				};
				return state === EMPTY ? state : EMPTY;
			default: return state;
		}
	},
	wire: {
		viewSchema: { parse: parseWire },
		view: (state) => state.ending
	}
};
//#endregion
//#region src/index.ts
const name = "dsh-icon";
const inject = [
	"agents",
	"sessions",
	"sessionController",
	"sessionProjections",
	"workspaceRegistry"
];
/**
* Install the host-side interrupted-turn continuation: register the projection
* and expose the owner-only `/dsh-icon` Connection RPC channel.
* @param ctx - Host plugin context.
*/
async function apply(ctx) {
	const handler = createContinuationHandler({
		ctx,
		projection: await ctx.sessionProjections.register(interruptedContinuationProjection),
		createUserMessage
	});
	ctx.inject(["connection", "webServer"], (scope) => {
		scope.connection.rpc.handle(CONTINUATION_CHANNEL, handler);
	});
}
//#endregion
export { apply, inject, name };
