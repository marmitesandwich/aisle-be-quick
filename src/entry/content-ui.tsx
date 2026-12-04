import { render } from 'preact';
import { App } from '../ui/App';
import stylesCss from '../ui/styles.css';

interface RuntimeLike {
  runtime?: {
    onMessage?: {
      addListener: (cb: (msg: unknown) => void) => void;
    };
  };
}

(() => {
  const globalAny = window as unknown as Record<string, unknown>;
  if (globalAny.__tescoFastShimMounted) return;
  globalAny.__tescoFastShimMounted = true;

  const host = document.createElement('div');
  host.id = 'tesco-fast-shim-root';
  host.style.position = 'fixed';
  host.style.zIndex = '2147483647';
  host.style.top = '0';
  host.style.left = '0';
  document.documentElement.appendChild(host);

  const shadow = host.attachShadow({ mode: 'open' });
  const styleEl = document.createElement('style');
  styleEl.textContent = stylesCss;
  shadow.appendChild(styleEl);

  const mountNode = document.createElement('div');
  shadow.appendChild(mountNode);

  let toggleFn: (() => void) | null = null;

  render(
    <App
      initialToggleRegister={(fn) => {
        toggleFn = fn;
      }}
    />,
    mountNode
  );

  const ext = ((globalThis as unknown as RuntimeLike).runtime
    ? (globalThis as unknown as RuntimeLike)
    : ((globalThis as Record<string, unknown>).browser ??
        (globalThis as Record<string, unknown>).chrome)) as RuntimeLike | undefined;

  ext?.runtime?.onMessage?.addListener((msg: unknown) => {
    if (
      typeof msg === 'object' &&
      msg !== null &&
      (msg as Record<string, unknown>).type === 'TOGGLE_OVERLAY'
    ) {
      toggleFn?.();
    }
  });
})();
