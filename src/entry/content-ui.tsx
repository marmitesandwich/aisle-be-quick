import { render } from 'preact';
import { App } from '../ui/App';
import stylesCss from '../ui/styles.css';

interface RuntimeLike {
  runtime?: {
    onMessage?: {
      addListener: (cb: (msg: unknown) => void) => void;
      removeListener?: (cb: (msg: unknown) => void) => void;
    };
  };
}

(() => {
  const globalAny = window as unknown as Record<string, unknown>;
  const prevCleanup = globalAny.__tescoFastShimCleanup;
  if (typeof prevCleanup === 'function') {
    try {
      (prevCleanup as () => void)();
    } catch {
      // Ignore cleanup failures from an unloaded realm
    }
  }

  // Always remove any orphaned DOM root left behind by an earlier extension reload
  document.getElementById('tesco-fast-shim-root')?.remove();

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

  const messageHandler = (msg: unknown) => {
    if (
      typeof msg === 'object' &&
      msg !== null &&
      (msg as Record<string, unknown>).type === 'TOGGLE_OVERLAY'
    ) {
      toggleFn?.();
    }
  };

  ext?.runtime?.onMessage?.addListener(messageHandler);

  globalAny.__tescoFastShimCleanup = () => {
    try {
      ext?.runtime?.onMessage?.removeListener?.(messageHandler);
    } catch {
      // ignore
    }
    try {
      render(null, mountNode);
    } catch {
      // ignore
    }
    host.remove();
  };
})();
