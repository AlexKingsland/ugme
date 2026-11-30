// Injected once per page. Class names are prefixed so theme CSS can't collide.
export const CSS = `
.ugme-canvas{display:block!important;position:relative;width:100%;height:var(--ugme-canvas-height,70vh);min-height:320px;overflow:hidden;
  background:var(--ugme-canvas-bg,#fff);touch-action:none;outline:none;-webkit-user-select:none;user-select:none;
  font-family:var(--ugme-font,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif)}
.ugme-canvas--banner{height:auto!important;min-height:0!important;touch-action:auto;-webkit-user-select:auto;user-select:auto}
.ugme-banner{display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;padding:20px 24px;color:var(--ugme-empty-fg,#111)}
.ugme-banner__text{flex:1 1 260px;min-width:0;font-size:15px;line-height:1.45}
.ugme-banner__text b{display:block;font-size:17px;margin-bottom:2px}
.ugme-banner__text span{opacity:.75}
.ugme-banner .ugme-empty__cta{flex:0 0 auto}
.ugme-center{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:1;pointer-events:none;text-align:center;
  width:max-content;max-width:min(86%,680px);padding:22px 34px;border-radius:28px;transition:opacity .35s ease,transform .35s ease}
.ugme-center--backdrop{background:color-mix(in srgb,var(--ugme-canvas-bg,#fff) 70%,transparent);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px)}
.ugme-center--static{position:static;transform:none;display:flex;flex-direction:column;align-items:center;max-width:min(92%,680px)}
.ugme-center--static .ugme-center__heading,.ugme-center--static .ugme-center__sub{display:block}
.ugme-center--hidden{opacity:0;transform:translate(-50%,-50%) scale(.97)}
.ugme-center__heading{margin:0;font-size:clamp(26px,4.6vw,58px);line-height:1.04;font-weight:700;letter-spacing:-.02em;color:inherit}
.ugme-center__sub{margin:10px 0 0;font-size:clamp(14px,1.5vw,18px);line-height:1.4;opacity:.75;color:inherit}
.ugme-canvas--idle,.ugme-canvas--idle .ugme-canvas__gl,.ugme-canvas--idle canvas{touch-action:pan-y pinch-zoom!important}
.ugme-enter{position:absolute;inset:0;z-index:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;padding:16px;margin:0;
  border:0;background:transparent;cursor:pointer;touch-action:pan-y pinch-zoom;-webkit-tap-highlight-color:transparent;font:inherit}
.ugme-canvas .ugme-bar{position:absolute;right:12px;bottom:12px;z-index:2;display:flex;align-items:center;gap:10px;white-space:nowrap}
.ugme-canvas .ugme-bar__item{display:inline-flex;align-items:center;gap:7px;height:40px;padding:0 17px;margin:0;border-radius:999px;font:inherit;font-size:14px;font-weight:600;
  line-height:1;text-decoration:none!important;cursor:pointer;-webkit-tap-highlight-color:transparent;transition:transform .2s ease,box-shadow .2s ease}
.ugme-canvas .ugme-bar__item svg{width:15px;height:15px}
.ugme-canvas .ugme-bar__explore svg{transition:transform .25s cubic-bezier(.2,.7,.3,1)}
.ugme-canvas .ugme-bar__explore:hover svg,.ugme-canvas .ugme-enter:focus-visible .ugme-bar__explore svg{transform:translateX(5px)}
.ugme-canvas .ugme-bar__explore{border:0;height:44px;padding:0 20px;font-size:15px;background:#111;color:#fff!important;box-shadow:0 8px 22px rgba(0,0,0,.24)}
.ugme-canvas .ugme-bar__share{border:1px solid rgba(0,0,0,.12);background:rgba(255,255,255,.94);color:#111!important;box-shadow:0 6px 18px rgba(0,0,0,.14);
  -webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px)}
.ugme-canvas .ugme-enter:hover .ugme-bar__explore,.ugme-canvas .ugme-enter:focus-visible .ugme-bar__explore{transform:scale(1.08);box-shadow:0 12px 28px rgba(0,0,0,.28)}
.ugme-canvas .ugme-enter:active .ugme-bar__explore{transform:scale(.97)}
.ugme-canvas .ugme-bar__item:hover,.ugme-canvas .ugme-bar__item:focus-visible{transform:scale(1.08);box-shadow:0 12px 28px rgba(0,0,0,.28)}
.ugme-canvas .ugme-bar__item:active{transform:scale(.97)}
.ugme-canvas .ugme-bar__item:focus-visible{outline:2px solid #111;outline-offset:3px}
.ugme-canvas .ugme-canvas__top{position:absolute;top:12px;right:12px;z-index:3;display:flex;align-items:center;gap:8px}
.ugme-canvas .ugme-canvas__top .ugme-canvas__exit{position:static}
.ugme-canvas .ugme-canvas__share--top{position:static;height:40px;padding:0 16px 0 13px;font-size:14px;background:rgba(255,255,255,.94);color:#111!important;
  border:1px solid rgba(0,0,0,.12);box-shadow:0 6px 18px rgba(0,0,0,.14);animation:ugme-exit-in .35s .25s backwards ease-out}
.ugme-canvas .ugme-canvas__fsnote--bottom{top:auto;bottom:16px;max-width:calc(100% - 32px)}
@media (max-width:480px){.ugme-canvas .ugme-canvas__long{display:none}.ugme-canvas .ugme-canvas__top{gap:6px}
  .ugme-canvas .ugme-canvas__share--top,.ugme-canvas .ugme-canvas__top .ugme-canvas__exit{padding:0 13px 0 11px;font-size:13px}}
.ugme-enter:focus-visible{outline:2px solid #111;outline-offset:-4px}
.ugme-canvas__exit{position:absolute;top:12px;right:12px;z-index:3;display:inline-flex;align-items:center;gap:7px;height:40px;padding:0 16px 0 13px;
  border-radius:999px;border:0;background:#111;color:#fff;font:600 14px/1 var(--ugme-font,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif);
  box-shadow:0 6px 18px rgba(0,0,0,.28);cursor:pointer;transition:transform .2s ease,box-shadow .2s ease;
  animation:ugme-exit-in .35s .25s backwards ease-out,ugme-exit-ping 1.4s .6s 2 ease-out}
.ugme-canvas__exit svg{width:15px;height:15px;transition:transform .25s ease}
.ugme-canvas__exit:hover,.ugme-canvas__exit:focus-visible{transform:translateY(-2px) scale(1.08);box-shadow:0 12px 28px rgba(0,0,0,.35),0 0 0 4px rgba(255,255,255,.7)}
.ugme-canvas__exit:hover svg{transform:rotate(90deg)}
.ugme-canvas__exit:active{transform:translateY(0) scale(.97)}
.ugme-canvas__exit:focus-visible{outline:2px solid #111;outline-offset:3px}
@keyframes ugme-exit-in{from{opacity:0;transform:translateY(-8px)}to{opacity:1;transform:none}}
@keyframes ugme-exit-ping{0%{box-shadow:0 6px 18px rgba(0,0,0,.28),0 0 0 0 rgba(17,17,17,.45)}100%{box-shadow:0 6px 18px rgba(0,0,0,.28),0 0 0 14px rgba(17,17,17,0)}}
.ugme-canvas__fsnote{position:absolute;top:16px;left:50%;transform:translateX(-50%);z-index:3;pointer-events:none;max-width:calc(100% - 230px);
  background:rgba(17,17,17,.85);color:#fff;font:500 13px/1.35 var(--ugme-font,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif);text-align:center;
  padding:10px 16px;border-radius:999px;backdrop-filter:blur(6px);transition:opacity .5s ease,transform .5s ease;animation:ugme-note-in .4s .3s backwards ease-out}
.ugme-canvas__fsnote b{font-weight:700}
.ugme-canvas__fsnote--hidden{opacity:0;transform:translate(-50%,-6px)}
@keyframes ugme-note-in{from{opacity:0;transform:translate(-50%,-8px)}to{opacity:1;transform:translateX(-50%)}}
@media (max-width:640px){.ugme-canvas__fsnote{top:62px;max-width:calc(100% - 32px);border-radius:14px}
  .ugme-canvas .ugme-canvas__chip{bottom:62px}}
@media (prefers-reduced-motion:reduce){.ugme-canvas__exit,.ugme-canvas__fsnote{animation:none}}
.ugme-canvas--full{position:fixed!important;inset:0!important;width:100vw!important;height:100dvh!important;z-index:2147483000}
.ugme-canvas__gl{position:absolute!important;inset:0;width:100%;height:100%;touch-action:none}
.ugme-canvas__gl canvas{display:block;touch-action:none}
.ugme-canvas__chip{position:absolute;left:50%;bottom:16px;transform:translateX(-50%);z-index:2;pointer-events:none;
  background:rgba(17,17,17,.78);color:#fff;font-size:12px;line-height:1;padding:9px 14px;border-radius:999px;
  white-space:nowrap;letter-spacing:.01em;transition:opacity .5s ease;backdrop-filter:blur(6px)}
.ugme-canvas__chip--hidden{opacity:0}
.ugme-canvas__chip--sample{white-space:normal;max-width:calc(100% - 32px);text-align:center;line-height:1.35}
.ugme-canvas__btn{position:absolute;top:12px;right:12px;z-index:2;width:36px;height:36px;border-radius:999px;border:0;
  background:rgba(255,255,255,.92);color:#111;box-shadow:0 1px 6px rgba(0,0,0,.18);cursor:pointer;display:grid;place-items:center;padding:0}
.ugme-canvas__btn svg{width:16px;height:16px}
.ugme-canvas__state{position:absolute;inset:0;display:grid;place-items:center;text-align:center;padding:24px;color:#6b7280;font-size:14px}
.ugme-canvas__state b{display:block;color:#111;font-size:15px;margin-bottom:4px}
.ugme-canvas__spinner{display:block;width:22px;height:22px;border-radius:50%;border:2px solid rgba(0,0,0,.12);border-top-color:#111;animation:ugme-spin .8s linear infinite}
.ugme-canvas__loading{display:flex;flex-direction:column;align-items:center;gap:10px}
.ugme-canvas__count{font-size:12px;color:#9ca3af;font-variant-numeric:tabular-nums}
@keyframes ugme-spin{to{transform:rotate(360deg)}}
.ugme-canvas__share{position:absolute;right:12px;bottom:12px;z-index:2;display:inline-flex;align-items:center;gap:6px;height:36px;padding:0 14px 0 11px;
  border-radius:999px;background:#111;color:#fff!important;font-size:13px;font-weight:600;text-decoration:none!important;box-shadow:0 1px 6px rgba(0,0,0,.18);line-height:1;
  transition:transform .2s ease,box-shadow .2s ease,background-color .2s ease,color .2s ease}
.ugme-canvas__share svg{width:15px;height:15px}
.ugme-canvas__share:hover,.ugme-canvas__share:focus-visible{transform:translateY(-2px) scale(1.08);box-shadow:0 12px 28px rgba(0,0,0,.3)}
.ugme-canvas__share:active{transform:translateY(0) scale(.97)}
.ugme-canvas__share:focus-visible{outline:2px solid #111;outline-offset:3px}
.ugme-empty{display:flex;flex-direction:column;align-items:center;max-width:380px;margin:0 auto;color:var(--ugme-empty-fg,#111)}
.ugme-empty__tiles{position:relative;width:176px;height:112px;margin-bottom:22px}
.ugme-empty__tile{position:absolute;top:0;width:68px;height:104px;border-radius:12px;display:grid;place-items:center;
  background:#f1f1f1;border:1px solid rgba(0,0,0,.07);color:#b5b5b5;box-shadow:0 4px 14px rgba(0,0,0,.06)}
.ugme-empty__tile svg{width:20px;height:20px}
.ugme-empty__tile--l{left:6px;transform:rotate(-9deg) translateY(8px)}
.ugme-empty__tile--r{right:6px;transform:rotate(9deg) translateY(8px)}
.ugme-empty__tile--c{left:54px;z-index:1;background:#fff;color:#9a9a9a;box-shadow:0 12px 30px rgba(0,0,0,.12)}
.ugme-empty__title{margin:0 0 8px;font-size:20px;line-height:1.25;font-weight:700;color:inherit;letter-spacing:-.01em}
.ugme-empty__text{margin:0 0 20px;font-size:15px;line-height:1.5;color:inherit;opacity:.68}
.ugme-empty__cta{display:inline-flex;align-items:center;gap:8px;height:44px;padding:0 20px 0 16px;border-radius:999px;background:#111;color:#fff!important;
  font-size:15px;font-weight:600;text-decoration:none!important;box-shadow:0 6px 18px rgba(0,0,0,.18);transition:transform .15s ease,box-shadow .15s ease}
.ugme-empty__cta:hover{transform:translateY(-1px);box-shadow:0 10px 24px rgba(0,0,0,.22)}
.ugme-empty__cta svg{width:16px;height:16px}

.ugme-overlay{position:fixed;inset:0;font-family:var(--ugme-font,inherit);z-index:2147483600;display:grid;place-items:center;padding:24px;
  background:rgba(10,10,10,.82);animation:ugme-fade .18s ease-out;touch-action:auto}
.ugme-overlay__frame{position:relative;max-width:min(92vw,1100px);max-height:86dvh;display:flex;flex-direction:column;align-items:center;gap:10px;
  animation:ugme-pop .26s cubic-bezier(.2,.8,.2,1)}
.ugme-overlay__media{position:relative;border-radius:14px;overflow:hidden;background:#000;box-shadow:0 20px 60px rgba(0,0,0,.45);line-height:0}
.ugme-overlay__media video,.ugme-overlay__media img{display:block;max-width:min(92vw,1100px);max-height:80dvh;width:auto;height:auto;background:#000}
.ugme-overlay__caption{color:rgba(255,255,255,.75);font-size:13px;line-height:1.4;text-align:center;max-width:60ch}
.ugme-overlay__media--with-products video,.ugme-overlay__media--with-products img{max-height:62dvh}
.ugme-overlay__media--with-caption video,.ugme-overlay__media--with-caption img{max-height:68dvh}
.ugme-overlay__media--with-products.ugme-overlay__media--with-caption video,.ugme-overlay__media--with-products.ugme-overlay__media--with-caption img{max-height:52dvh}
.ugme-overlay__meta{display:flex;align-items:center;justify-content:center;gap:8px;flex-wrap:wrap;color:rgba(255,255,255,.85);font-size:13px;line-height:1}
.ugme-overlay__verified{display:inline-flex;align-items:center;gap:5px;padding:6px 10px 6px 8px;border-radius:999px;background:rgba(16,185,129,.18);color:#6ee7b7;font-weight:600;font-size:12px}
.ugme-overlay__verified svg{width:13px;height:13px}
.ugme-overlay__verified--brand{background:rgba(255,255,255,.16);color:#fff;padding:6px 10px}
.ugme-overlay__author{font-weight:600;color:#fff}
.ugme-overlay__report{margin-left:4px;padding:6px 8px;border:0;background:none;color:rgba(255,255,255,.6);font:500 12px/1 var(--ugme-font,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif);cursor:pointer;text-decoration:underline;text-underline-offset:2px}
.ugme-overlay__report:hover,.ugme-overlay__report:focus-visible{color:#fff}
.ugme-report{width:min(calc(100vw - 48px),420px);background:#fff;color:#111;border-radius:14px;padding:16px;display:flex;flex-direction:column;gap:10px;
  font:14px/1.4 var(--ugme-font,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif);box-shadow:0 12px 40px rgba(0,0,0,.35);text-align:left;max-height:40dvh;overflow:auto}
.ugme-report__title{margin:0;font-weight:600;font-size:15px}
.ugme-report__reasons{display:flex;flex-direction:column;gap:6px}
.ugme-report__reason{display:flex;gap:8px;align-items:flex-start;cursor:pointer;font-size:14px}
.ugme-report__reason input{margin:2px 0 0;accent-color:#111}
.ugme-report__input{width:100%;box-sizing:border-box;border:1px solid #d4d4d4;border-radius:8px;padding:8px 10px;font:inherit;font-size:14px;color:#111;background:#fff;resize:vertical}
.ugme-report__error{margin:0;color:#b91c1c;font-size:13px}
.ugme-report__actions{display:flex;justify-content:flex-end;align-items:center;gap:12px}
.ugme-report__link{border:0;background:none;padding:6px 4px;color:#555;font:inherit;cursor:pointer}
.ugme-report__send{border:0;border-radius:999px;background:#111;color:#fff;padding:9px 16px;font:600 14px/1 var(--ugme-font,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif);cursor:pointer}
.ugme-report__send:disabled{opacity:.6;cursor:default}
.ugme-overlay__caption{margin:2px auto 0;max-width:min(calc(100vw - 48px),520px);color:rgba(255,255,255,.92);font-size:14px;line-height:1.45;text-align:center;white-space:pre-line;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.ugme-overlay__caption--more{cursor:pointer}
.ugme-overlay__caption--open{display:block;-webkit-line-clamp:unset;max-height:18dvh;overflow-y:auto;cursor:pointer}
.ugme-products{display:flex;flex-direction:column;gap:8px;width:min(calc(100vw - 48px),420px)}
.ugme-product{display:grid;grid-template-columns:52px 1fr auto;align-items:center;gap:12px;padding:8px 10px 8px 8px;border-radius:12px;background:#fff;color:#111;text-align:left;box-shadow:0 6px 24px rgba(0,0,0,.25)}
.ugme-product__media{display:block;width:52px;height:52px;border-radius:8px;overflow:hidden;background:#f3f4f6}
.ugme-product__media img{width:100%;height:100%;object-fit:cover;display:block}
.ugme-product__body{min-width:0}
.ugme-product__title{display:block;font-size:14px;font-weight:600;color:#111!important;text-decoration:none!important;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ugme-product__price{font-size:13px;color:#4b5563;margin-top:2px}
.ugme-product__actions{display:flex;flex-direction:column;align-items:stretch;gap:4px}
.ugme-product__btn{border:0;border-radius:999px;background:#111;color:#fff!important;font-size:12px;font-weight:600;padding:8px 12px;cursor:pointer;white-space:nowrap;text-align:center;text-decoration:none!important;font-family:inherit;line-height:1.2}
.ugme-product__btn:disabled{opacity:.6;cursor:default}
.ugme-product__btn--done{background:#059669}
.ugme-product__btn--muted{background:#e5e7eb;color:#6b7280!important;cursor:default}
.ugme-product__link{font-size:12px;color:#4b5563!important;text-align:center;text-decoration:underline!important}
.ugme-overlay__close{position:fixed;top:14px;right:14px;width:40px;height:40px;border-radius:999px;border:0;cursor:pointer;
  background:rgba(255,255,255,.14);color:#fff;display:grid;place-items:center;padding:0}
.ugme-overlay__close:hover{background:rgba(255,255,255,.24)}
.ugme-overlay__close svg{width:18px;height:18px}
.ugme-overlay__buffer{position:absolute;inset:0;display:grid;place-items:center;pointer-events:none}
.ugme-overlay__buffer .ugme-canvas__spinner{border-color:rgba(255,255,255,.25);border-top-color:#fff}
@keyframes ugme-fade{from{opacity:0}to{opacity:1}}
@keyframes ugme-pop{from{opacity:0;transform:translate(var(--ugme-dx,0),var(--ugme-dy,0)) scale(.3)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){.ugme-overlay,.ugme-overlay__frame{animation:none}}
`;

let injected = false;
export function injectStyles() {
  if (injected || typeof document === "undefined") return;
  injected = true;
  const el = document.createElement("style");
  el.setAttribute("data-ugme-canvas-styles", "");
  el.textContent = CSS;
  document.head.appendChild(el);
}
