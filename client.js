window.__ModuleLoader__.load({
	id: "dsh-icon",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		//#region \0rolldown/runtime.js
		var __create = Object.create;
		var __defProp = Object.defineProperty;
		var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
		var __getOwnPropNames = Object.getOwnPropertyNames;
		var __getProtoOf = Object.getPrototypeOf;
		var __hasOwnProp = Object.prototype.hasOwnProperty;
		var __copyProps = (to, from, except, desc) => {
			if (from && typeof from === "object" || typeof from === "function") for (var keys = __getOwnPropNames(from), i = 0, n = keys.length, key; i < n; i++) {
				key = keys[i];
				if (!__hasOwnProp.call(to, key) && key !== except) __defProp(to, key, {
					get: ((k) => from[k]).bind(null, key),
					enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable
				});
			}
			return to;
		};
		var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(isNodeMode || !mod || !mod.__esModule || !__hasOwnProp.call(mod, "default") ? __defProp(target, "default", {
			value: mod,
			enumerable: true
		}) : target, mod));
		//#endregion
		let react = require("react");
		react = __toESM(react, 1);
		let react_dom = require("react-dom");
		let _deepseek_ai_dsh_client_ui_primitives = require("@deepseek-ai/dsh-client-ui-primitives");
		let react_jsx_runtime = require("react/jsx-runtime");
		//#region src/client/helpers.ts
		/**
		* Resolves the active main session ID from the Cordis Context.
		* Priority:
		* 1. `ctx.uiSession.adapter.current.getSnapshot().key` (DSH 0.1.6a2+ / 0.2.0-rc.2 standard)
		* 2. `ctx.sessions.list.getSnapshot().byId` candidate with `retainedBy.mainView > 0`
		* 3. `ctx.sessions.list.getSnapshot().current` (legacy fallback)
		*/
		function resolveMainSessionId(ctx) {
			if (!ctx) return void 0;
			try {
				const currentKey = (ctx.uiSession ?? ctx.get?.("uiSession"))?.adapter?.current?.getSnapshot?.()?.key;
				if (typeof currentKey === "string" && currentKey.length > 0) return currentKey;
			} catch {}
			try {
				const listSnapshot = ctx.sessions?.list?.getSnapshot?.();
				if (listSnapshot?.byId && typeof listSnapshot.byId === "object") {
					const mainCandidate = Object.values(listSnapshot.byId).find((candidate) => candidate && (candidate.retainedBy?.mainView ?? 0) > 0);
					const candidateId = mainCandidate?.id ?? mainCandidate?.sessionId;
					if (candidateId) return candidateId;
					if (typeof listSnapshot.current === "string" && listSnapshot.current.length > 0) return listSnapshot.current;
				}
			} catch {}
		}
		/**
		* Checks whether the specified or current main session is in a blank/empty state.
		*/
		function isSessionBlank(ctx, sessionId) {
			if (!ctx) return true;
			const id = sessionId ?? resolveMainSessionId(ctx);
			if (!id) return true;
			try {
				const session = (ctx.sessions?.list?.getSnapshot?.())?.byId?.[id];
				if (session) {
					if (typeof session.blank === "boolean") return session.blank;
					return false;
				}
			} catch {}
			return true;
		}
		/**
		* Checks whether the right sidebar is currently expanded via ctx.sidebarRight.
		*/
		function isSidebarRightExpanded(ctx) {
			if (!ctx) return false;
			try {
				const sidebarRight = ctx.sidebarRight ?? ctx.get?.("sidebarRight");
				if (typeof sidebarRight?.isExpanded === "function") return Boolean(sidebarRight.isExpanded());
			} catch {}
			return false;
		}
		/**
		* Safely invokes `sidebarRight.toggleExpanded()`.
		* Returns true if the service call succeeded.
		* Returns false if the service is missing, method threw (e.g. no mounted surface),
		* allowing callers to execute a DOM-level fallback.
		*/
		function toggleSidebarRight(ctx) {
			if (!ctx) return false;
			try {
				const sidebarRight = ctx.sidebarRight ?? ctx.get?.("sidebarRight");
				if (sidebarRight && typeof sidebarRight.toggleExpanded === "function") {
					sidebarRight.toggleExpanded();
					return true;
				}
			} catch (err) {
				console.warn("[dsh-icon] sidebarRight.toggleExpanded threw, will use DOM fallback:", err);
			}
			return false;
		}
		/**
		* Checks whether any session is actively running.
		* Priority:
		* 1. `ctx.uiSession.sessionStatus` Map snapshot (DSH 0.2.0-rc.2 authoritative status source)
		* 2. `ctx.sessions.list.byId` summary running flag (if populated)
		* 3. Active session binding snapshot running state
		*/
		function isAnySessionRunning(ctx) {
			if (!ctx) return false;
			try {
				const statusMap = (ctx.uiSession ?? ctx.get?.("uiSession"))?.sessionStatus?.getSnapshot?.();
				if (statusMap && typeof statusMap.values === "function") {
					for (const status of statusMap.values()) if (status?.running === true) return true;
				}
			} catch {}
			try {
				const listSnapshot = ctx.sessions?.list?.getSnapshot?.();
				if (listSnapshot?.byId && typeof listSnapshot.byId === "object") {
					if (Object.values(listSnapshot.byId).some((s) => s && s.running === true)) return true;
				}
			} catch {}
			try {
				const currentId = resolveMainSessionId(ctx);
				if (currentId && typeof ctx.sessions?.binding === "function") {
					if (ctx.sessions.binding(currentId)?.session?.getSnapshot?.()?.running === true) return true;
				}
			} catch {}
			return false;
		}
		//#endregion
		//#region src/client/BlankSessionExpandButton.tsx
		const CSS_TAG_ID = "dsh-icon:hero-expand-button-styles";
		let styleRefCount = 0;
		function ensureStyles() {
			if (typeof document === "undefined") return () => {};
			styleRefCount++;
			let style = document.querySelector(`style[data-plugin-css="${CSS_TAG_ID}"]`);
			if (!style) {
				style = document.createElement("style");
				style.dataset.plugin = "dsh-icon";
				style.dataset.pluginCss = CSS_TAG_ID;
				style.textContent = `
      .dsh-icon-hero-expand-btn {
        position: absolute;
        top: 11px;
        right: 12px;
        width: 28px;
        height: 28px;
        color: var(--dsw-alias-label-secondary, rgba(255, 255, 255, 0.65));
        cursor: pointer;
        background: transparent;
        border: none;
        border-radius: 28px;
        display: inline-flex;
        justify-content: center;
        align-items: center;
        padding: 6px;
        z-index: 25;
        box-sizing: border-box;
        transition: background var(--ds-transition-duration-fast, 0.15s) ease,
                    color var(--ds-transition-duration-fast, 0.15s) ease;
      }
      .dsh-icon-hero-expand-btn:hover {
        background: var(--dsw-alias-interactive-bg-hover, rgba(255, 255, 255, 0.08));
        color: var(--dsw-alias-label-primary, #ffffff);
      }
      .dsh-icon-hero-expand-btn svg {
        width: 15px;
        height: 15px;
        transform: scaleX(-1);
      }
    `;
				document.head.appendChild(style);
			}
			return () => {
				styleRefCount--;
				if (styleRefCount <= 0) {
					styleRefCount = 0;
					document.querySelector(`style[data-plugin-css="${CSS_TAG_ID}"]`)?.remove();
				}
			};
		}
		function FallbackPanelIcon() {
			return /* @__PURE__ */ (0, react_jsx_runtime.jsx)("svg", {
				width: "15",
				height: "15",
				viewBox: "0 0 16 16",
				fill: "none",
				style: { transform: "scaleX(-1)" },
				xmlns: "http://www.w3.org/2000/svg",
				children: /* @__PURE__ */ (0, react_jsx_runtime.jsx)("path", {
					fillRule: "evenodd",
					clipRule: "evenodd",
					d: "M9.67272 0.522841C10.8339 0.522841 11.76 0.522714 12.4963 0.602493C13.2453 0.683657 13.8789 0.854248 14.4264 1.25197C14.7504 1.48739 15.0355 1.77247 15.2709 2.0965C15.6686 2.64394 15.8392 3.27758 15.9204 4.02655C16.0002 4.7629 16 5.68895 16 6.85014V9.14986C16 10.3111 16.0002 11.2371 15.9204 11.9735C15.8392 12.7224 15.6686 13.3561 15.2709 13.9035C15.0355 14.2275 14.7504 14.5126 14.4264 14.748C13.8789 15.1458 13.2453 15.3163 12.4963 15.3975C11.76 15.4773 10.8339 15.4772 9.67272 15.4772H6.3273C5.16611 15.4772 4.24006 15.4773 3.50371 15.3975C2.75474 15.3163 2.1211 15.1458 1.57366 14.748C1.24963 14.5126 0.964549 14.2275 0.729131 13.9035C0.331407 13.3561 0.160817 12.7224 0.0796529 11.9735C-0.000126137 11.2371 1.25338e-09 10.3111 1.25338e-09 9.14986V6.85014C1.25329e-09 5.68895 -0.000126137 4.7629 0.0796529 4.02655C0.160817 3.27758 0.331407 2.64394 0.729131 2.0965C0.964549 1.77247 1.24963 1.48739 1.57366 1.25197C2.1211 0.854248 2.75474 0.683657 3.50371 0.602493C4.24006 0.522714 5.16611 0.522841 6.3273 0.522841H9.67272ZM5.54303 1.88715V14.1118C5.78636 14.1128 6.04709 14.1169 6.3273 14.1169H9.67272C10.8639 14.1169 11.7032 14.1164 12.3493 14.0465C12.9824 13.9779 13.3497 13.8494 13.6268 13.6482C13.8354 13.4966 14.0195 13.3125 14.1711 13.1039C14.3723 12.8268 14.5007 12.4595 14.5693 11.8264C14.6393 11.1803 14.6398 10.341 14.6398 9.14986V6.85014C14.6398 5.65896 14.6393 4.81967 14.5693 4.1736C14.5007 3.54048 14.3723 3.17318 14.1711 2.89609C14.0195 2.68747 13.8354 2.50337 13.6268 2.35179C13.3497 2.1506 12.9824 2.02212 12.3493 1.95353C11.7032 1.88358 10.8639 1.88307 9.67272 1.88307H6.3273C6.04709 1.88307 5.78636 1.8862 5.54303 1.88715ZM4.1828 1.91166C3.99125 1.9216 3.8148 1.93577 3.65076 1.95353C3.01764 2.02212 2.65034 2.1506 2.37325 2.35179C2.16463 2.50337 1.98052 2.68747 1.82895 2.89609C1.62776 3.17318 1.49928 3.54048 1.43069 4.1736C1.36074 4.81967 1.36023 5.65896 1.36023 6.85014V9.14986C1.36023 10.341 1.36074 11.1803 1.43069 11.8264C1.49928 12.4595 1.62776 12.8268 1.82895 13.1039C1.98052 13.3125 2.16463 13.4966 2.37325 13.6482C2.65034 13.8494 3.01764 13.9779 3.65076 14.0465C4.24006 14.1164 5.07937 14.1169 6.27055 14.1169H9.61597C9.89618 14.1169 10.1569 14.1128 10.4002 14.1118V1.88715Z",
					fill: "currentColor"
				})
			});
		}
		function BlankSessionExpandButton({ ctx }) {
			const [shouldShow, setShouldShow] = (0, react.useState)(false);
			const [targetContainer, setTargetContainer] = (0, react.useState)(null);
			(0, react.useEffect)(() => {
				return ensureStyles();
			}, []);
			const checkState = (0, react.useCallback)(() => {
				if (typeof document === "undefined") return;
				if (document.querySelector("[data-settings-panel], [data-settings-page]")) {
					setShouldShow(false);
					return;
				}
				const sessionBlank = isSessionBlank(ctx, resolveMainSessionId(ctx));
				const heroEl = document.querySelector("[data-phase=\"hero\"]");
				const headerHiddenEl = document.querySelector("header[class*=\"headerHidden\"], [data-slot=\"conversation.session.header\"] > header[class*=\"headerHidden\"]");
				const nativeExpandBtn = document.querySelector("[data-sidebar-right-expand]:not([data-dsh-icon-hero])");
				if (!((sessionBlank || heroEl !== null || headerHiddenEl !== null) && nativeExpandBtn === null)) {
					setShouldShow(false);
					return;
				}
				let isExpanded = isSidebarRightExpanded(ctx);
				if (!isExpanded) {
					if (document.querySelector("[data-sidebar-right-open], [data-sidebar-right-expanded], [data-rightbar-open]")) isExpanded = true;
				}
				const show = !isExpanded;
				const container = heroEl || document.querySelector("[data-slot=\"main.conversation\"] > div") || document.querySelector("[class*=\"wSkVaW_root\"]") || document.querySelector("[data-dsh-center-col]") || document.querySelector("[class*=\"centerCol\"]");
				setTargetContainer(container);
				setShouldShow(show);
			}, [ctx]);
			(0, react.useEffect)(() => {
				checkState();
				const unsubSessions = ctx.sessions?.list?.subscribe?.(checkState);
				const uiSession = ctx.uiSession ?? ctx.get?.("uiSession");
				const unsubUiSession = uiSession?.adapter?.current?.subscribe?.(checkState);
				const unsubSessionStatus = uiSession?.sessionStatus?.subscribe?.(checkState);
				let observer = null;
				if (typeof MutationObserver !== "undefined" && typeof document !== "undefined") {
					observer = new MutationObserver(() => {
						checkState();
					});
					observer.observe(document.body, {
						attributes: true,
						attributeFilter: [
							"data-phase",
							"data-sidebar-right-open",
							"data-sidebar-right-expanded",
							"data-rightbar-open",
							"data-rightbar-collapsed",
							"data-sidebar-collapsed",
							"class",
							"aria-hidden"
						],
						subtree: true,
						childList: true
					});
				}
				if (typeof window !== "undefined") window.addEventListener("resize", checkState);
				return () => {
					unsubSessions?.();
					unsubUiSession?.();
					unsubSessionStatus?.();
					observer?.disconnect();
					if (typeof window !== "undefined") window.removeEventListener("resize", checkState);
				};
			}, [checkState, ctx]);
			const handleExpand = (0, react.useCallback)(() => {
				if (toggleSidebarRight(ctx)) {
					setShouldShow(false);
					return;
				}
				if (typeof document !== "undefined") {
					const nativeBtn = document.querySelector("[data-sidebar-right-expand]:not([data-dsh-icon-hero])");
					if (nativeBtn) {
						nativeBtn.click();
						setShouldShow(false);
						return;
					}
					const toggleBtn = document.querySelector("[data-sidebar-right-toggle]");
					if (toggleBtn) {
						toggleBtn.click();
						setShouldShow(false);
						return;
					}
				}
			}, [ctx]);
			if (!shouldShow) return null;
			const label = (() => {
				try {
					const bound = ctx.get("locale")?.bind?.("sidebarRight");
					const text = bound?.("chrome.expand");
					if (text && text !== "chrome.expand") return text;
				} catch {}
				return ctx.get("locale")?.getPreference?.() === "en" ? "Expand sidebar" : "展开侧边栏";
			})();
			const buttonElement = /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
				type: "button",
				className: "dsh-icon-hero-expand-btn",
				"aria-label": label,
				title: label,
				"data-sidebar-right-expand": "true",
				"data-dsh-icon-hero": "true",
				onClick: handleExpand,
				children: typeof _deepseek_ai_dsh_client_ui_primitives.IconPanelLeftOutlineRegular !== "undefined" ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.IconPanelLeftOutlineRegular, { size: 16 }) : /* @__PURE__ */ (0, react_jsx_runtime.jsx)(FallbackPanelIcon, {})
			});
			const content = typeof _deepseek_ai_dsh_client_ui_primitives.Tooltip !== "undefined" ? /* @__PURE__ */ (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives.Tooltip, {
				label,
				side: "bottom",
				delayMs: 500,
				children: buttonElement
			}) : buttonElement;
			if (targetContainer && targetContainer !== document.body) return (0, react_dom.createPortal)(content, targetContainer);
			return content;
		}
		//#endregion
		//#region src/client/favicon-running.ts
		/**
		* The exact DeepSeek whale SVG path d from favicon.svg (viewBox 0 0 50 50).
		*/
		const WHALE_PATH_D = "M48.8354 10.0479C48.3232 9.79199 48.1025 10.2798 47.8032 10.5278C47.7007 10.6079 47.6143 10.7119 47.5273 10.8076C46.7793 11.624 45.9048 12.1597 44.7622 12.0957C43.0923 12 41.666 12.5356 40.4058 13.8398C40.1377 12.2319 39.2476 11.272 37.8926 10.6558C37.1836 10.3359 36.4668 10.0156 35.9702 9.31982C35.6235 8.82373 35.5293 8.27197 35.356 7.72754C35.2456 7.3999 35.1353 7.06396 34.7651 7.00781C34.3633 6.94385 34.2056 7.2876 34.0479 7.57568C33.418 8.75195 33.1733 10.0479 33.1973 11.3599C33.2524 14.312 34.4736 16.6641 36.8999 18.3359C37.1758 18.5278 37.2466 18.7197 37.1597 19C36.9946 19.5757 36.7974 20.1357 36.624 20.7119C36.5137 21.0801 36.3486 21.1597 35.9624 21C34.6309 20.4321 33.481 19.5918 32.4644 18.5757C30.7393 16.8721 29.1792 14.9917 27.2334 13.52C26.7764 13.1758 26.3193 12.856 25.8467 12.5518C23.8618 10.584 26.1069 8.96777 26.627 8.77588C27.1704 8.57568 26.8159 7.8877 25.0591 7.896C23.3022 7.90381 21.6953 8.50391 19.647 9.30371C19.3477 9.42383 19.0322 9.51172 18.7095 9.58398C16.8501 9.22363 14.9199 9.14355 12.9033 9.37598C9.10596 9.80762 6.07275 11.6396 3.84326 14.7681C1.16455 18.5278 0.53418 22.7998 1.30664 27.2559C2.11768 31.9521 4.46582 35.8398 8.07373 38.8799C11.8159 42.0322 16.1255 43.5762 21.041 43.2803C24.0269 43.104 27.3516 42.6963 31.1016 39.4561C32.0469 39.936 33.0396 40.1279 34.686 40.272C35.9546 40.3921 37.1758 40.208 38.1211 40.0078C39.6021 39.688 39.4995 38.2881 38.9639 38.0322C34.623 35.9678 35.5762 36.8081 34.71 36.1279C36.9155 33.4639 40.2402 30.6958 41.54 21.728C41.6426 21.0161 41.5557 20.5679 41.54 19.9917C41.5322 19.6396 41.6108 19.5039 42.0049 19.4639C43.0923 19.3359 44.1479 19.0317 45.1167 18.4878C47.9292 16.9199 49.064 14.3438 49.3315 11.2559C49.3711 10.7837 49.3237 10.2959 48.8354 10.0479ZM24.3262 37.8398C20.1196 34.4639 18.0791 33.3521 17.2358 33.3999C16.4482 33.4482 16.5898 34.3682 16.7632 34.9678C16.9443 35.5601 17.1812 35.9683 17.5117 36.4878C17.7402 36.832 17.8979 37.3442 17.2832 37.728C15.9282 38.584 13.5728 37.4399 13.4624 37.3838C10.7207 35.7358 8.42822 33.5601 6.81348 30.584C5.25342 27.7197 4.34766 24.6479 4.19775 21.3677C4.1582 20.5757 4.38672 20.2959 5.15869 20.1519C6.17529 19.96 7.22314 19.9199 8.23926 20.0718C12.5327 20.7119 16.1885 22.6719 19.2529 25.7759C21.002 27.5439 22.3252 29.6558 23.6885 31.7202C25.1377 33.9121 26.6978 36 28.6831 37.7119C29.3843 38.312 29.9434 38.7681 30.479 39.104C28.8643 39.2881 26.1699 39.3281 24.3262 37.8398ZM26.3433 24.6001C26.3433 24.248 26.6191 23.9678 26.9658 23.9678C27.0444 23.9678 27.1152 23.9839 27.1782 24.0078C27.2651 24.04 27.3438 24.0879 27.4067 24.1602C27.5171 24.272 27.5801 24.4321 27.5801 24.6001C27.5801 24.9521 27.3042 25.2319 26.9575 25.2319C26.6108 25.2319 26.3433 24.9521 26.3433 24.6001ZM32.6064 27.8799C32.2046 28.0479 31.8027 28.1919 31.4165 28.208C30.8179 28.2397 30.1641 27.9922 29.8096 27.688C29.2583 27.2158 28.8643 26.9521 28.6987 26.1279C28.6279 25.7759 28.6675 25.2319 28.7305 24.9199C28.8721 24.248 28.7144 23.8159 28.2495 23.4238C27.8716 23.104 27.3911 23.0161 26.8633 23.0161C26.666 23.0161 26.4849 22.9277 26.3511 22.856C26.1304 22.7441 25.9492 22.4639 26.1226 22.1201C26.1777 22.0078 26.4458 21.7358 26.5088 21.688C27.2256 21.272 28.0527 21.4077 28.8169 21.7197C29.5259 22.0161 30.0615 22.5601 30.834 23.3281C31.6216 24.2559 31.7632 24.5117 32.2124 25.208C32.5669 25.752 32.8901 26.312 33.1104 26.9521C33.2446 27.3521 33.0713 27.6802 32.6064 27.8799Z";
		var FaviconRunningManager = class {
			ctx;
			originalFavicons = [];
			isRunning = false;
			canvas = null;
			whalePath = null;
			disposeSessionsSub = null;
			mutationObserver = null;
			worker = null;
			workerBlobUrl = null;
			fallbackInterval = null;
			startTime = 0;
			constructor(ctx) {
				this.ctx = ctx;
			}
			start() {
				this.saveOriginalFavicon();
				this.setupWorker();
				this.setupSubscriptions();
				this.check();
			}
			dispose() {
				this.stopAnimation();
				this.restoreOriginalFavicon();
				this.disposeSessionsSub?.();
				this.mutationObserver?.disconnect();
				this.destroyWorker();
			}
			saveOriginalFavicon() {
				if (typeof document === "undefined") return;
				const validLinks = Array.from(document.querySelectorAll("link[rel*='icon']")).filter((link) => {
					const href = link.getAttribute("href") || link.href;
					return href && !href.startsWith("data:");
				});
				if (validLinks.length > 0) this.originalFavicons = validLinks.map((link) => ({
					rel: link.getAttribute("rel") || "icon",
					href: link.getAttribute("href") || link.href,
					type: link.getAttribute("type") || void 0,
					media: link.getAttribute("media") || void 0,
					sizes: link.getAttribute("sizes") || void 0
				}));
				else if (this.originalFavicons.length === 0) this.originalFavicons = [{
					rel: "icon",
					type: "image/svg+xml",
					href: "./favicon-dark.svg",
					media: "(prefers-color-scheme: dark)"
				}, {
					rel: "icon",
					type: "image/svg+xml",
					href: "./favicon.svg",
					media: "(prefers-color-scheme: light)"
				}];
			}
			restoreOriginalFavicon() {
				if (typeof document === "undefined") return;
				const targetSnapshots = this.originalFavicons.length > 0 ? this.originalFavicons : [{
					rel: "icon",
					type: "image/svg+xml",
					href: "./favicon-dark.svg",
					media: "(prefers-color-scheme: dark)"
				}, {
					rel: "icon",
					type: "image/svg+xml",
					href: "./favicon.svg",
					media: "(prefers-color-scheme: light)"
				}];
				const currentLinks = Array.from(document.querySelectorAll("link[rel*='icon']"));
				if (currentLinks.length === targetSnapshots.length) currentLinks.forEach((link, idx) => {
					const snap = targetSnapshots[idx];
					if (!snap) return;
					link.rel = snap.rel;
					link.href = snap.href;
					if (snap.type) link.setAttribute("type", snap.type);
					else link.removeAttribute("type");
					if (snap.media) link.setAttribute("media", snap.media);
					else link.removeAttribute("media");
					if (snap.sizes) link.setAttribute("sizes", snap.sizes);
					else link.removeAttribute("sizes");
				});
				else {
					currentLinks.forEach((l) => l.remove());
					targetSnapshots.forEach((snap) => {
						const link = document.createElement("link");
						link.rel = snap.rel;
						link.href = snap.href;
						if (snap.type) link.setAttribute("type", snap.type);
						if (snap.media) link.setAttribute("media", snap.media);
						if (snap.sizes) link.setAttribute("sizes", snap.sizes);
						document.head.appendChild(link);
					});
				}
			}
			/**
			* Set up a dedicated Web Worker timer.
			* Browsers throttle window setTimeout/setInterval to 1000ms in background tabs,
			* but Web Worker timers are exempt from the 1s background tab timer clamp.
			*/
			setupWorker() {
				if (typeof Worker === "undefined" || typeof Blob === "undefined") return;
				try {
					const blob = new Blob([`
        let timer = null;
        self.onmessage = function(e) {
          if (e.data === 'start') {
            if (timer) clearInterval(timer);
            timer = setInterval(function() {
              self.postMessage('tick');
            }, 75);
          } else if (e.data === 'stop') {
            if (timer) {
              clearInterval(timer);
              timer = null;
            }
          }
        };
      `], { type: "application/javascript" });
					this.workerBlobUrl = URL.createObjectURL(blob);
					this.worker = new Worker(this.workerBlobUrl);
					this.worker.onmessage = (e) => {
						if (e.data === "tick" && this.isRunning) this.renderFrame();
					};
				} catch (err) {
					console.warn("[dsh-icon] Dedicated Worker creation failed, using fallback interval", err);
					this.worker = null;
				}
			}
			destroyWorker() {
				if (this.worker) {
					this.worker.terminate();
					this.worker = null;
				}
				if (this.workerBlobUrl) {
					URL.revokeObjectURL(this.workerBlobUrl);
					this.workerBlobUrl = null;
				}
			}
			setupSubscriptions() {
				const unsubSessions = this.ctx.sessions?.list?.subscribe?.(() => {
					this.check();
				});
				const uiSession = this.ctx.uiSession ?? this.ctx.get?.("uiSession");
				const unsubUiSession = uiSession?.adapter?.current?.subscribe?.(() => {
					this.check();
				});
				const unsubSessionStatus = uiSession?.sessionStatus?.subscribe?.(() => {
					this.check();
				});
				this.disposeSessionsSub = () => {
					unsubSessions?.();
					unsubUiSession?.();
					unsubSessionStatus?.();
				};
				if (typeof MutationObserver !== "undefined" && typeof document !== "undefined") {
					this.mutationObserver = new MutationObserver(() => {
						this.check();
					});
					this.mutationObserver.observe(document.body, {
						attributes: true,
						attributeFilter: [
							"data-running",
							"data-session-running",
							"data-stop-button",
							"aria-label"
						],
						subtree: true,
						childList: true
					});
				}
			}
			check() {
				let running = isAnySessionRunning(this.ctx);
				if (!running && typeof document !== "undefined") {
					if (document.querySelector("[data-stop-button], button[aria-label*=\"Stop\"], button[aria-label*=\"停止\"], [data-session-running=\"true\"]") !== null) running = true;
				}
				this.updateRunning(running);
			}
			updateRunning(running) {
				if (this.isRunning === running) return;
				this.isRunning = running;
				if (running) this.startAnimation();
				else {
					this.stopAnimation();
					this.restoreOriginalFavicon();
				}
			}
			startAnimation() {
				this.startTime = typeof performance !== "undefined" ? performance.now() : Date.now();
				if (!this.canvas && typeof document !== "undefined") {
					this.canvas = document.createElement("canvas");
					this.canvas.width = 64;
					this.canvas.height = 64;
				}
				if (!this.whalePath && typeof Path2D !== "undefined") try {
					this.whalePath = new Path2D(WHALE_PATH_D);
				} catch (err) {
					console.warn("[dsh-icon] Path2D initialization failed", err);
				}
				this.renderFrame();
				if (this.worker) this.worker.postMessage("start");
				else this.fallbackInterval = setInterval(() => {
					this.renderFrame();
				}, 75);
			}
			stopAnimation() {
				if (this.worker) this.worker.postMessage("stop");
				if (this.fallbackInterval) {
					clearInterval(this.fallbackInterval);
					this.fallbackInterval = null;
				}
			}
			renderFrame() {
				if (!this.canvas) return;
				const ctx = this.canvas.getContext("2d");
				if (!ctx) return;
				const elapsed = ((typeof performance !== "undefined" ? performance.now() : Date.now()) - this.startTime) / 1e3;
				ctx.clearRect(0, 0, 64, 64);
				if (this.whalePath) {
					ctx.save();
					const scale = 36 / 50;
					const offset = (64 - 50 * scale) / 2;
					ctx.translate(offset, offset);
					ctx.scale(scale, scale);
					ctx.fillStyle = "#2b66ff";
					ctx.fill(this.whalePath);
					ctx.restore();
				}
				const angle = elapsed * 3.5 % (2 * Math.PI);
				ctx.save();
				ctx.translate(32, 32);
				ctx.rotate(angle);
				ctx.beginPath();
				ctx.arc(0, 0, 27, 0, 1.25 * Math.PI);
				ctx.strokeStyle = "#00e5ff";
				ctx.lineWidth = 4.5;
				ctx.lineCap = "round";
				ctx.shadowColor = "#00e5ff";
				ctx.shadowBlur = 5;
				ctx.stroke();
				ctx.restore();
				const pulse = (Math.sin(elapsed * 5.2) + 1) / 2;
				ctx.save();
				ctx.beginPath();
				ctx.arc(50, 50, 4.5 + pulse * 1.5, 0, 2 * Math.PI);
				ctx.fillStyle = "#10b981";
				ctx.shadowColor = "#10b981";
				ctx.shadowBlur = 6;
				ctx.fill();
				ctx.restore();
				const dataUrl = this.canvas.toDataURL("image/png");
				this.applyFavicon(dataUrl);
			}
			applyFavicon(dataUrl) {
				if (typeof document === "undefined") return;
				const links = document.querySelectorAll("link[rel*='icon']");
				if (links.length > 0) links.forEach((link) => {
					link.href = dataUrl;
					link.type = "image/png";
				});
				else {
					const link = document.createElement("link");
					link.rel = "icon";
					link.type = "image/png";
					link.href = dataUrl;
					document.head.appendChild(link);
				}
			}
		};
		//#endregion
		//#region src/client/notification-settings.ts
		/** Settings are local to this browser; absent values default to enabled. */
		const ENABLED_KEY = "dsh-icon:notification-enabled";
		const PREVIEW_KEY = "dsh-icon:notification-preview";
		function readNotificationSetting(key) {
			try {
				return typeof localStorage === "undefined" || localStorage.getItem(key) !== "false";
			} catch {
				return true;
			}
		}
		//#endregion
		//#region src/client/task-notifications.ts
		const FALLBACK_BODY = "一个会话的任务运行已结束。";
		const PREVIEW_LIMIT = 120;
		function cleanText(value) {
			const text = value.replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, " ").replace(/\s+/gu, " ").trim();
			const chars = Array.from(text);
			return chars.length > PREVIEW_LIMIT ? chars.slice(0, 119).join("") + "…" : text;
		}
		/** Must be called directly from a user gesture; never prompts on startup. */
		async function requestTaskNotificationPermission() {
			if (typeof Notification === "undefined" || typeof Notification.requestPermission !== "function") return "unsupported";
			try {
				return await Notification.requestPermission();
			} catch {
				return Notification.permission;
			}
		}
		var TaskNotificationManager = class {
			previous = /* @__PURE__ */ new Map();
			knownSubagents = /* @__PURE__ */ new Set();
			unsubscribe;
			active = false;
			runs = /* @__PURE__ */ new Map();
			inflight = /* @__PURE__ */ new Map();
			pending = /* @__PURE__ */ new Set();
			ctx;
			constructor(ctx) {
				this.ctx = ctx;
			}
			start() {
				if (this.active) return;
				const status = this.ctx.uiSession?.sessionStatus;
				if (!status) return;
				this.active = true;
				this.capture(false);
				this.unsubscribe = status.subscribe(() => this.capture(true));
				this.capture(true);
			}
			dispose() {
				this.active = false;
				this.unsubscribe?.();
				this.unsubscribe = void 0;
				for (const cancel of this.pending) cancel();
				this.pending.clear();
				for (const id of this.inflight.keys()) this.cancelInflight(id);
				this.runs.clear();
				this.previous.clear();
				this.knownSubagents.clear();
			}
			capture(notify) {
				if (!this.active) return;
				const snapshot = this.ctx.uiSession?.sessionStatus?.getSnapshot();
				if (!snapshot) return;
				const next = /* @__PURE__ */ new Map();
				const nextSubagents = /* @__PURE__ */ new Set();
				for (const [id, state] of snapshot) {
					if (state?.running !== true && state?.running !== false) continue;
					next.set(id, state.running);
					const subagent = this.knownSubagents.has(id) || this.isSubagent(id);
					if (subagent) nextSubagents.add(id);
					if (state.running && this.previous.get(id) !== true) {
						this.cancelInflight(id);
						this.runs.set(id, {
							end: this.latestEnd(id),
							cancelled: false
						});
					}
					if (notify && this.previous.get(id) === true && state.running === false && this.isBackground() && !subagent) {
						const run = this.runs.get(id);
						if (run) {
							const pending = this.inflight.get(id) ?? /* @__PURE__ */ new Set();
							pending.add(run);
							this.inflight.set(id, pending);
							this.send(id, run).finally(() => {
								pending.delete(run);
								if (!pending.size && this.inflight.get(id) === pending) this.inflight.delete(id);
							});
						}
					}
					if (!state.running) this.runs.delete(id);
				}
				for (const id of this.runs.keys()) if (!next.has(id)) this.runs.delete(id);
				for (const id of this.inflight.keys()) if (!next.has(id)) this.cancelInflight(id);
				this.previous = next;
				this.knownSubagents = nextSubagents;
			}
			cancelInflight(id) {
				const pending = this.inflight.get(id);
				if (!pending) return;
				this.inflight.delete(id);
				for (const run of pending) {
					run.cancelled = true;
					run.cancelWait?.();
				}
			}
			isSubagent(id) {
				const sessionId = id;
				try {
					if (this.ctx.sessions?.list?.getSnapshot()?.byId?.[sessionId]?.origin === "subagent") return true;
				} catch {}
				try {
					if (this.ctx.sessions?.subagentAddress?.(sessionId)) return true;
				} catch {}
				try {
					if (this.ctx.sessions?.binding(sessionId)?.session?.getSnapshot()?.subagent != null) return true;
				} catch {}
				return false;
			}
			isBackground() {
				return typeof document !== "undefined" && (document.visibilityState !== "visible" || typeof document.hasFocus === "function" && !document.hasFocus());
			}
			source(id) {
				try {
					return this.ctx.sessions?.binding(id)?.eventSource;
				} catch {
					return;
				}
			}
			latestEnd(id) {
				try {
					const entries = this.source(id)?.getSnapshot().entries;
					if (!Array.isArray(entries)) return void 0;
					for (let i = entries.length - 1; i >= 0; i--) if (entries[i]?.type === "event" && entries[i].event?.type === "turn/end") return entries[i].event;
				} catch {}
			}
			async awaitEnd(id, run) {
				const source = this.source(id);
				if (!source || typeof source.subscribe !== "function") return void 0;
				return new Promise((resolve) => {
					let done = false;
					let unsubscribe;
					let timer;
					const finish = (event) => {
						if (done) return;
						done = true;
						unsubscribe?.();
						if (timer) clearTimeout(timer);
						this.pending.delete(cancel);
						if (run?.cancelWait === cancel) delete run.cancelWait;
						resolve(event);
					};
					const cancel = () => finish();
					const check = () => {
						if (!this.active || run?.cancelled) return finish();
						const end = this.latestEnd(id);
						const previous = run?.end;
						if (end && (typeof end.seq === "number" && typeof previous?.seq === "number" ? end.seq > previous.seq : previous === void 0)) finish(end);
					};
					this.pending.add(cancel);
					if (run) run.cancelWait = cancel;
					try {
						unsubscribe = source.subscribe(check);
					} catch {
						finish();
						return;
					}
					if (done) {
						unsubscribe?.();
						return;
					}
					timer = setTimeout(finish, 500);
					check();
				});
			}
			preview(id) {
				try {
					if (!readNotificationSetting("dsh-icon:notification-preview")) return FALLBACK_BODY;
					const entries = this.ctx.sessions?.binding(id)?.eventSource.getSnapshot().entries;
					if (!Array.isArray(entries)) return FALLBACK_BODY;
					for (let i = entries.length - 1; i >= 0; i--) {
						const entry = entries[i];
						if (entry?.type !== "event") continue;
						if (entry.event?.type === "turn/start" || entry.event?.type === "user/message") return FALLBACK_BODY;
						if (entry.event?.type !== "assistant/message") continue;
						const content = entry.event.data?.message?.content;
						if (!Array.isArray(content)) return FALLBACK_BODY;
						return cleanText(content.filter((block) => block?.type === "text" && typeof block.text === "string").map((block) => block.text).join(" ")) || FALLBACK_BODY;
					}
				} catch {}
				return FALLBACK_BODY;
			}
			async send(id, run) {
				if (!readNotificationSetting("dsh-icon:notification-enabled") || typeof Notification === "undefined" || Notification.permission !== "granted") return;
				const end = await this.awaitEnd(id, run);
				if (!this.active || run?.cancelled || !readNotificationSetting("dsh-icon:notification-enabled")) return;
				const reason = end?.data?.reason;
				const cleanError = cleanText(reason?.kind === "error" && typeof reason.error?.message === "string" ? reason.error.message : "");
				const title = reason?.kind === "error" ? "生成失败" : "任务运行已结束";
				const options = { body: readNotificationSetting("dsh-icon:notification-preview") && cleanError ? cleanError : this.source(id)?.subscribe && !end ? FALLBACK_BODY : this.preview(id) };
				try {
					if (typeof navigator !== "undefined" && navigator.serviceWorker?.getRegistration) {
						const registration = await navigator.serviceWorker.getRegistration();
						if (!this.active || run?.cancelled || !readNotificationSetting("dsh-icon:notification-enabled")) return;
						if (registration?.showNotification) {
							await registration.showNotification(title, options);
							return;
						}
					}
				} catch {}
				if (!this.active || run?.cancelled || !readNotificationSetting("dsh-icon:notification-enabled")) return;
				try {
					new Notification(title, options);
				} catch {}
			}
		};
		//#endregion
		//#region src/client/NotificationPermissionButton.tsx
		/** Notification permission is requested only in response to an explicit gesture. */
		function NotificationPermissionButton() {
			const [permission, setPermission] = (0, react.useState)(() => typeof Notification === "undefined" ? "unsupported" : Notification.permission);
			const [enabled, setEnabled] = (0, react.useState)(() => readNotificationSetting(ENABLED_KEY));
			const [preview, setPreview] = (0, react.useState)(() => readNotificationSetting(PREVIEW_KEY));
			const [message, setMessage] = (0, react.useState)("");
			const request = async () => {
				const result = await requestTaskNotificationPermission();
				setPermission(result);
				if (result === "default") setMessage("未获得通知授权");
			};
			const changeSetting = (key, value, update) => {
				try {
					localStorage.setItem(key, String(value));
					update(value);
					setMessage("");
				} catch {
					setMessage("无法保存通知设置");
				}
			};
			return /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("section", {
				"aria-label": "通知设置",
				style: { padding: "16px 0" },
				children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("h3", { children: "通知设置" }), /* @__PURE__ */ (0, react_jsx_runtime.jsxs)("div", { children: [
					permission === "default" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("button", {
						type: "button",
						onClick: request,
						children: "开启任务结束通知"
					}),
					permission === "denied" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", { children: "通知已被禁止，请在浏览器设置中开启。" }),
					permission === "unsupported" && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("p", { children: "当前浏览器不支持通知。" }),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
						style: { display: "block" },
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
							type: "checkbox",
							checked: enabled,
							onChange: (e) => changeSetting(ENABLED_KEY, e.target.checked, setEnabled)
						}), "任务结束时发送通知"]
					}),
					/* @__PURE__ */ (0, react_jsx_runtime.jsxs)("label", {
						style: { display: "block" },
						children: [/* @__PURE__ */ (0, react_jsx_runtime.jsx)("input", {
							type: "checkbox",
							checked: preview,
							onChange: (e) => changeSetting(PREVIEW_KEY, e.target.checked, setPreview)
						}), "通知显示 AI 回复摘要（可能显示在锁屏）"]
					}),
					message && /* @__PURE__ */ (0, react_jsx_runtime.jsx)("span", {
						role: "status",
						children: message
					})
				] })]
			});
		}
		//#endregion
		//#region src/client/interrupted-continuation.ts
		/**
		* Client bridge for continuing a turn interrupted by the user.
		*
		* DSH's native composer derives its Continue action from the
		* `conversationContinuation` projection and routes the empty queue prompt
		* through `Session.prompt`. This module locally, per retained Session:
		*  - merges `dshIconInterruptedContinuation` into the
		*    `conversationContinuation` face while native continuation is absent, so
		*    the native InputBar button changes from disabled Send to Continue;
		*  - hides pending inbox input and accepted steering echoes from the native
		*    composer while that continuation is offered, because DSH assumes pending
		*    input owns the next turn and otherwise suppresses its Continue action;
		*  - wraps the instance remote `session.prompt` entry so only an empty queue
		*    prompt for an active plugin interruption reaches `/dsh-icon`
		*    `continueInterrupted`; everything else delegates natively; and
		*  - restores every patch when the binding ends or the plugin unloads.
		*
		* Native `conversationContinuation` always takes precedence, normal
		* submissions never enter the wrapper, and no DOM is read or modified.
		*/
		const DSH_ICON_RPC_CHANNEL = "/dsh-icon";
		const CONTINUE_INTERRUPTED_METHOD = "continueInterrupted";
		/** Normalize an interruption projection value into a valid ending event seq. */
		function interruptedEndingSeq(value) {
			return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
		}
		/** Native wire value is a continuation seq or its null/undefined absence. */
		function isPresentContinuation(value) {
			return value !== null && value !== void 0;
		}
		/**
		* Mint a browser-safe RFC 9562 v4 request id. `crypto.randomUUID` is absent on
		* plain-HTTP LAN pages, so the random-bytes path stays available everywhere.
		*/
		function createContinuationRequestId() {
			const webCrypto = globalThis.crypto;
			if (typeof webCrypto?.randomUUID === "function") return webCrypto.randomUUID();
			if (typeof webCrypto?.getRandomValues === "function") {
				const bytes = webCrypto.getRandomValues(/* @__PURE__ */ new Uint8Array(16));
				bytes[6] = (bytes[6] ?? 0) & 15 | 64;
				bytes[8] = (bytes[8] ?? 0) & 63 | 128;
				const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
				return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
			}
			return `dsh-icon-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
		}
		/**
		* Whether one inbox row is pending human steering that blocks DSH's native
		* Continue action.
		*/
		function isPendingHumanInboxRow(value) {
			return isObject(value) && isObject(value.source) && value.source.kind === "user";
		}
		/**
		* Hide pending human inbox rows from the native composer while a plugin
		* continuation is offered. DSH's InputBar and retry entry both refuse to act
		* while `next-step` holds a human steer or `next-turn` is non-empty, leaving a
		* preserved steering message stranded after a manual stop. Non-blocking rows
		* (for example runtime context) keep their wire shape and order.
		* @param value - current `inbox` projection wire snapshot.
		* @returns the same snapshot when nothing blocks continuation, otherwise a
		* masked copy with an empty next-turn queue and no human next-step rows.
		*/
		function maskPendingInboxSnapshot(value) {
			if (!isObject(value)) return value;
			const nextTurn = Array.isArray(value["next-turn"]) ? value["next-turn"] : void 0;
			const nextStep = Array.isArray(value["next-step"]) ? value["next-step"] : void 0;
			if (nextTurn === void 0 && nextStep === void 0) return value;
			const hasQueuedTurn = nextTurn !== void 0 && nextTurn.length > 0;
			const visibleNextStep = nextStep === void 0 ? void 0 : nextStep.filter((row) => !isPendingHumanInboxRow(row));
			const removedPendingSteer = nextStep !== void 0 && visibleNextStep !== void 0 && visibleNextStep.length !== nextStep.length;
			if (!hasQueuedTurn && !removedPendingSteer) return value;
			return {
				...value,
				...nextTurn === void 0 ? {} : { "next-turn": [] },
				...visibleNextStep === void 0 ? {} : { "next-step": visibleNextStep }
			};
		}
		/**
		* Hide accepted local steering echoes from the Session snapshot while a plugin
		* continuation is offered. DSH keeps these echoes until the queued message is
		* admitted; with the host turn aborted and the message still pending, the
		* native composer would otherwise keep Continue suppressed.
		* @param value - current Session snapshot.
		* @returns a snapshot with an empty `pendingSubmissions` list when needed.
		*/
		function maskPendingSubmissionsSnapshot(value) {
			if (!isObject(value)) return value;
			const pending = value.pendingSubmissions;
			if (!Array.isArray(pending) || pending.length === 0) return value;
			return {
				...value,
				pendingSubmissions: []
			};
		}
		/**
		* Wrap the native `inbox` projection face so pending human input is hidden
		* only while this plugin's interruption continuation is the active action.
		* Native continuation always wins, and a cleared interruption restores the
		* real inbox unchanged.
		*/
		function createMaskedInboxFace(nativeInboxFace, nativeContinuationFace, interruptedFace, isDisposed, listeners) {
			let hasCache = false;
			let cachedSource;
			let cachedMasked = false;
			let cachedResult;
			return {
				getSnapshot: () => {
					const source = nativeInboxFace.getSnapshot();
					const masked = !isDisposed() && !isPresentContinuation(nativeContinuationFace.getSnapshot()) && interruptedEndingSeq(interruptedFace.getSnapshot()) !== null;
					if (hasCache && cachedSource === source && cachedMasked === masked) return cachedResult;
					hasCache = true;
					cachedSource = source;
					cachedMasked = masked;
					cachedResult = masked ? maskPendingInboxSnapshot(source) : source;
					return cachedResult;
				},
				subscribe: (listener) => {
					listeners.add(listener);
					const stopInbox = nativeInboxFace.subscribe(listener);
					const stopNative = nativeContinuationFace.subscribe(listener);
					const stopInterrupted = interruptedFace.subscribe(listener);
					let active = true;
					return () => {
						if (!active) return;
						active = false;
						listeners.delete(listener);
						stopInbox();
						stopNative();
						stopInterrupted();
					};
				}
			};
		}
		/**
		* Match the native `Session.prompt` remote payload that represents an empty
		* queue continuation for this exact Session.
		*/
		function isEmptyQueuePromptForSession(payload, sessionId) {
			if (!isObject(payload)) return false;
			if (payload.sessionId !== sessionId) return false;
			if (payload.mode !== "queue") return false;
			return Array.isArray(payload.content) && payload.content.length === 0;
		}
		/**
		* Merge the native failed-turn continuation face with the plugin interruption
		* face. Native wins whenever it holds a value; the plugin value is returned
		* only while native is absent. The merged face is identity-stable and stops
		* exposing the plugin value once disposed.
		*/
		function createMergedFace(nativeFace, interruptedFace, isDisposed, listeners) {
			return {
				getSnapshot: () => {
					const native = nativeFace.getSnapshot();
					if (isPresentContinuation(native)) return native;
					if (isDisposed()) return native;
					const endingSeq = interruptedEndingSeq(interruptedFace.getSnapshot());
					return endingSeq === null ? native : endingSeq;
				},
				subscribe: (listener) => {
					listeners.add(listener);
					const stopNative = nativeFace.subscribe(listener);
					const stopInterrupted = interruptedFace.subscribe(listener);
					let active = true;
					return () => {
						if (!active) return;
						active = false;
						listeners.delete(listener);
						stopNative();
						stopInterrupted();
					};
				}
			};
		}
		function promptFailure(code, message, details) {
			const error = new Error(message);
			error.name = "RemoteError";
			error.code = code;
			error.details = details;
			error.isDSHRemoteError = true;
			return {
				ok: false,
				error
			};
		}
		function errorMessageOf(value) {
			if (value instanceof Error) return value.message;
			if (isObject(value) && typeof value.message === "string") return value.message;
		}
		function errorCodeOf(value) {
			if (isObject(value) && typeof value.code === "string" && value.code.length > 0) return value.code;
		}
		function linkAbort(signal, controller) {
			if (signal === void 0) return () => {};
			const abort = () => {
				controller.abort(signal.reason);
			};
			if (signal.aborted) {
				abort();
				return () => {};
			}
			signal.addEventListener("abort", abort, { once: true });
			return () => {
				signal.removeEventListener("abort", abort);
			};
		}
		function isObject(value) {
			return typeof value === "object" && value !== null;
		}
		function isObservableFace(value) {
			return isObject(value) && typeof value.getSnapshot === "function" && typeof value.subscribe === "function";
		}
		/**
		* Locally wrap one retained DSH Session:
		*  - replace `projections.faceOf('conversationContinuation')` with a stable
		*    merged face;
		*  - mask pending inbox and accepted steering rows while that face offers the
		*    plugin continuation, so the native composer shows its Continue action;
		*  - replace the instance `remote` with a forwarding proxy whose
		*    `session.prompt` routes only empty queue prompts for the plugin
		*    interruption to `continueInterrupted`; and
		*  - restore every patch when the hook is disposed.
		* @param options - session, RPC caller, and freshness check.
		* @returns the live hook, or undefined when the session lacks the DSH shape.
		*/
		function installInterruptedContinuationHook(options) {
			const { session, sessionId, call, isActive } = options;
			const projections = session.projections;
			if (projections === void 0 || typeof projections.faceOf !== "function") return void 0;
			const remote = session.remote;
			if (!isObject(remote)) return void 0;
			const originalSessionRemote = remote.session;
			if (!isObject(originalSessionRemote) || typeof originalSessionRemote.prompt !== "function") return void 0;
			const originalFaceOf = projections.faceOf;
			const nativeFace = originalFaceOf.call(projections, "conversationContinuation");
			const interruptedFace = originalFaceOf.call(projections, "dshIconInterruptedContinuation");
			if (!isObservableFace(nativeFace) || !isObservableFace(interruptedFace)) return void 0;
			const nativeInboxFace = originalFaceOf.call(projections, "inbox");
			const createRequestId = options.createRequestId ?? createContinuationRequestId;
			let disposed = false;
			let activeAttempt;
			const faceListeners = /* @__PURE__ */ new Set();
			const mergedFace = createMergedFace(nativeFace, interruptedFace, () => disposed, faceListeners);
			const maskedInboxFace = isObservableFace(nativeInboxFace) ? createMaskedInboxFace(nativeInboxFace, nativeFace, interruptedFace, () => disposed, faceListeners) : void 0;
			const originalGetSnapshot = typeof session.getSnapshot === "function" ? session.getSnapshot : void 0;
			let hasSnapshotCache = false;
			let cachedSnapshotSource;
			let cachedSnapshotMasked = false;
			let cachedSnapshotResult;
			const maskedGetSnapshot = originalGetSnapshot === void 0 ? void 0 : () => {
				const source = originalGetSnapshot.call(session);
				const masked = !disposed && !isPresentContinuation(nativeFace.getSnapshot()) && interruptedEndingSeq(interruptedFace.getSnapshot()) !== null;
				if (hasSnapshotCache && cachedSnapshotSource === source && cachedSnapshotMasked === masked) return cachedSnapshotResult;
				hasSnapshotCache = true;
				cachedSnapshotSource = source;
				cachedSnapshotMasked = masked;
				cachedSnapshotResult = masked ? maskPendingSubmissionsSnapshot(source) : source;
				return cachedSnapshotResult;
			};
			const delegatePrompt = (payload, signal) => originalSessionRemote.prompt(payload, signal);
			const wrappedPrompt = async (payload, signal) => {
				if (!isEmptyQueuePromptForSession(payload, sessionId)) return delegatePrompt(payload, signal);
				if (isPresentContinuation(nativeFace.getSnapshot())) return delegatePrompt(payload, signal);
				const endingSeq = interruptedEndingSeq(interruptedFace.getSnapshot());
				if (disposed || endingSeq === null) return delegatePrompt(payload, signal);
				if (isActive !== void 0 && !isActive()) return promptFailure("dsh-icon/continuation-stale", "The interrupted Session is no longer active.", { endingSeq });
				if (activeAttempt !== void 0) return promptFailure("dsh-icon/continuation-busy", "An interrupted continuation is already in flight.", { endingSeq });
				if (signal?.aborted) return promptFailure("gateway/cancelled", "Interrupted continuation was cancelled.", {});
				const requestId = typeof payload.requestId === "string" && payload.requestId.length > 0 ? payload.requestId : createRequestId();
				const request = Object.freeze({
					sessionId,
					requestId,
					endingSeq
				});
				const controller = new AbortController();
				const detachAbort = linkAbort(signal, controller);
				const attempt = {
					requestId,
					endingSeq,
					controller
				};
				activeAttempt = attempt;
				try {
					const result = await call(request, controller.signal);
					if (disposed) return promptFailure("dsh-icon/continuation-stale", "The interrupted continuation was discarded because the plugin unloaded.", { endingSeq });
					if (controller.signal.aborted) return signal?.aborted ? promptFailure("gateway/cancelled", "Interrupted continuation was cancelled.", {}) : promptFailure("dsh-icon/continuation-stale", "Interrupted continuation was discarded before settlement.", { endingSeq });
					const accepted = result.ok && isObject(result.value) ? result.value.accepted : void 0;
					if (accepted === true) {
						const currentEnding = interruptedEndingSeq(interruptedFace.getSnapshot());
						if (currentEnding !== null && currentEnding !== endingSeq) return promptFailure("dsh-icon/continuation-stale", "The interruption changed before the continuation settled.", { endingSeq });
						return {
							ok: true,
							value: { accepted: true }
						};
					}
					if (accepted === false) return promptFailure("dsh-icon/continuation-rejected", "The interrupted turn could not be continued.", { endingSeq });
					if (!result.ok) return promptFailure(errorCodeOf(result.error) ?? "dsh-icon/continuation-failed", errorMessageOf(result.error) ?? "Interrupted continuation failed.", { endingSeq });
					return promptFailure("dsh-icon/continuation-invalid-response", "The Host returned an invalid continuation result.", { endingSeq });
				} catch (error) {
					if (disposed) return promptFailure("dsh-icon/continuation-stale", "The interrupted continuation was discarded because the plugin unloaded.", { endingSeq });
					if (signal?.aborted) return promptFailure("gateway/cancelled", "Interrupted continuation was cancelled.", {});
					return promptFailure(errorCodeOf(error) ?? "dsh-icon/continuation-failed", errorMessageOf(error) ?? "Interrupted continuation failed.", { endingSeq });
				} finally {
					detachAbort();
					if (activeAttempt === attempt) activeAttempt = void 0;
				}
			};
			const wrappedSessionRemote = new Proxy(originalSessionRemote, { get(target, property, receiver) {
				if (property === "prompt") return wrappedPrompt;
				return Reflect.get(target, property, receiver);
			} });
			const wrappedRemote = new Proxy(remote, { get(target, property, receiver) {
				if (property === "session") return wrappedSessionRemote;
				return Reflect.get(target, property, receiver);
			} });
			const ownFaceOf = Object.getOwnPropertyDescriptor(projections, "faceOf");
			const wrappedFaceOf = function(key) {
				if (key === "conversationContinuation") return mergedFace;
				if (key === "inbox" && maskedInboxFace !== void 0) return maskedInboxFace;
				return originalFaceOf.call(projections, key);
			};
			const ownRemote = Object.getOwnPropertyDescriptor(session, "remote");
			const ownGetSnapshot = Object.getOwnPropertyDescriptor(session, "getSnapshot");
			try {
				Object.defineProperty(projections, "faceOf", {
					configurable: true,
					enumerable: ownFaceOf?.enumerable ?? false,
					writable: true,
					value: wrappedFaceOf
				});
				Object.defineProperty(session, "remote", {
					configurable: true,
					enumerable: ownRemote?.enumerable ?? true,
					writable: true,
					value: wrappedRemote
				});
				if (maskedGetSnapshot !== void 0) Object.defineProperty(session, "getSnapshot", {
					configurable: true,
					enumerable: ownGetSnapshot?.enumerable ?? false,
					writable: true,
					value: maskedGetSnapshot
				});
			} catch {
				if (ownFaceOf !== void 0) Object.defineProperty(projections, "faceOf", ownFaceOf);
				else delete projections.faceOf;
				if (ownRemote !== void 0) Object.defineProperty(session, "remote", ownRemote);
				else delete session.remote;
				if (maskedGetSnapshot !== void 0) {
					if (ownGetSnapshot !== void 0) Object.defineProperty(session, "getSnapshot", ownGetSnapshot);
					else delete session.getSnapshot;
				}
				return;
			}
			const dispose = () => {
				if (disposed) return;
				disposed = true;
				activeAttempt?.controller.abort();
				activeAttempt = void 0;
				if (projections.faceOf === wrappedFaceOf) {
					if (ownFaceOf !== void 0) Object.defineProperty(projections, "faceOf", ownFaceOf);
					else delete projections.faceOf;
				}
				if (session.remote === wrappedRemote) {
					if (ownRemote !== void 0) Object.defineProperty(session, "remote", ownRemote);
					else delete session.remote;
				}
				if (maskedGetSnapshot !== void 0 && session.getSnapshot === maskedGetSnapshot) {
					if (ownGetSnapshot !== void 0) Object.defineProperty(session, "getSnapshot", ownGetSnapshot);
					else delete session.getSnapshot;
				}
				for (const listener of [...faceListeners]) try {
					listener();
				} catch {}
			};
			return {
				mergedFace,
				get disposed() {
					return disposed;
				},
				dispose
			};
		}
		/**
		* Follow retained Session bindings and install one hook per Session object.
		* The bridge reconciles on list/current changes and restores every hook on
		* plugin teardown.
		*/
		var InterruptedContinuationBridge = class {
			installed = /* @__PURE__ */ new Map();
			stops = [];
			disposed = false;
			started = false;
			options;
			constructor(options) {
				this.options = options;
			}
			/** Number of live Session hooks installed by this bridge. */
			get size() {
				return this.installed.size;
			}
			start() {
				if (this.disposed || this.started) return;
				this.started = true;
				this.reconcile();
				this.subscribe(this.options.sessions.list, () => {
					this.reconcile();
				});
				const current = this.options.uiSession?.adapter?.current;
				if (current !== void 0) this.subscribe(current, () => {
					this.reconcile();
				});
			}
			dispose() {
				if (this.disposed) return;
				this.disposed = true;
				for (const stop of this.stops.splice(0)) try {
					stop();
				} catch {}
				for (const record of this.installed.values()) record.hook.dispose();
				this.installed.clear();
			}
			subscribe(source, listener) {
				try {
					const stop = source.subscribe(listener);
					if (typeof stop === "function") this.stops.push(stop);
				} catch {}
			}
			reconcile() {
				if (this.disposed) return;
				const ids = /* @__PURE__ */ new Set();
				try {
					const snapshot = this.options.sessions.list.getSnapshot();
					for (const id of Object.keys(snapshot?.byId ?? {})) ids.add(id);
				} catch {}
				try {
					const key = this.options.uiSession?.adapter?.current?.getSnapshot()?.key;
					if (typeof key === "string" && key.length > 0) ids.add(key);
				} catch {}
				const live = /* @__PURE__ */ new Map();
				for (const id of ids) {
					let binding;
					try {
						binding = this.options.sessions.binding?.(id);
					} catch {}
					const session = binding?.session;
					if (session === void 0 || session === null || typeof session !== "object") continue;
					const sessionId = typeof binding?.sessionId === "string" && binding.sessionId.length > 0 ? binding.sessionId : id;
					live.set(session, {
						session,
						sessionId
					});
				}
				for (const [session, record] of [...this.installed]) {
					if (live.has(session)) continue;
					let stillBound = false;
					try {
						stillBound = this.options.sessions.binding?.(record.sessionId)?.session === session;
					} catch {}
					if (stillBound) {
						live.set(session, {
							session,
							sessionId: record.sessionId
						});
						continue;
					}
					record.hook.dispose();
					this.installed.delete(session);
				}
				for (const [session, { sessionId }] of live) {
					if (this.installed.has(session)) continue;
					const hook = installInterruptedContinuationHook({
						session,
						sessionId,
						call: this.options.call,
						...this.options.createRequestId === void 0 ? {} : { createRequestId: this.options.createRequestId },
						isActive: () => {
							if (this.disposed) return false;
							try {
								return this.options.sessions.binding?.(sessionId)?.session === session;
							} catch {
								return false;
							}
						}
					});
					if (hook !== void 0) this.installed.set(session, {
						sessionId,
						hook
					});
				}
			}
		};
		//#endregion
		//#region src/client/index.ts
		const inject = [
			"slots",
			"sessions",
			"uiSession",
			"uiSession.sessionStatus",
			"sidebarRight",
			"locale",
			"connection"
		];
		function apply(ctx) {
			ctx.slots.inject("shell.overlay", () => ctx.slots.register({
				name: "shell.overlay",
				id: "dsh-icon:sidebar-expand-hero",
				order: 50
			}, () => react.default.createElement(BlankSessionExpandButton, { ctx })));
			ctx.slots.inject("plugins.bundle.config", () => ctx.slots.register({
				name: "plugins.bundle.config",
				key: "dsh-icon",
				id: "dsh-icon:notification-permission"
			}, () => react.default.createElement(NotificationPermissionButton)));
			const notificationManager = new TaskNotificationManager(ctx);
			notificationManager.start();
			const faviconManager = new FaviconRunningManager(ctx);
			faviconManager.start();
			const connection = ctx.connection ?? (typeof ctx.get === "function" ? ctx.get("connection") : void 0);
			let continuationBridge;
			if (connection !== void 0 && typeof connection.rpc?.call === "function" && ctx.sessions !== void 0 && typeof ctx.sessions.list?.getSnapshot === "function") {
				const call = (payload, signal) => connection.rpc.call(DSH_ICON_RPC_CHANNEL, CONTINUE_INTERRUPTED_METHOD, payload, signal);
				continuationBridge = new InterruptedContinuationBridge({
					sessions: ctx.sessions,
					...ctx.uiSession === void 0 ? {} : { uiSession: ctx.uiSession },
					call
				});
				continuationBridge.start();
			}
			ctx.effect(() => {
				return () => {
					continuationBridge?.dispose();
					faviconManager.dispose();
					notificationManager.dispose();
				};
			}, "dsh-icon: runtime feature lifecycle");
		}
		//#endregion
		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});

//# sourceMappingURL=client.js.map