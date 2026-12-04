interface SimpleTab {
  id?: number;
  url?: string;
}

interface WebExtApi {
  action?: {
    onClicked?: {
      addListener: (cb: (tab: SimpleTab) => void | Promise<void>) => void;
    };
  };
  runtime?: {
    onInstalled?: {
      addListener: (cb: () => void | Promise<void>) => void;
    };
  };
  scripting?: {
    executeScript: (opts: {
      target: { tabId: number };
      files: string[];
      world?: 'ISOLATED' | 'MAIN';
    }) => Promise<unknown>;
  };
  tabs?: {
    query: (info: { url: string | string[] }) => Promise<SimpleTab[]>;
    sendMessage: (tabId: number, message: unknown) => Promise<unknown>;
    create: (props: { url: string }) => Promise<unknown>;
  };
}

const ext = ((globalThis as Record<string, unknown>).browser ??
  (globalThis as Record<string, unknown>).chrome) as WebExtApi | undefined;

async function reinjectContentUi(tabId: number): Promise<void> {
  try {
    await ext?.scripting?.executeScript({
      target: { tabId },
      files: ['main-tap.js'],
      world: 'MAIN',
    });
  } catch {
    // Fallback cleanly if MAIN-world hot-swap isn't supported on this tab
  }
  await ext?.scripting?.executeScript({
    target: { tabId },
    files: ['content-ui.js'],
  });
}

ext?.runtime?.onInstalled?.addListener(async () => {
  try {
    const tabs = await ext.tabs?.query({ url: 'https://www.tesco.com/*' });
    if (!tabs) return;
    for (const tab of tabs) {
      if (tab.id !== undefined) {
        try {
          await reinjectContentUi(tab.id);
        } catch {
          // Ignore tabs where script injection is not allowed
        }
      }
    }
  } catch {
    // Ignore query failures
  }
});

ext?.action?.onClicked?.addListener(async (tab) => {
  if (tab.id !== undefined && tab.url?.startsWith('https://www.tesco.com/')) {
    try {
      await ext.tabs?.sendMessage(tab.id, { type: 'TOGGLE_OVERLAY' });
      return;
    } catch {
      try {
        await reinjectContentUi(tab.id);
        await ext.tabs?.sendMessage(tab.id, { type: 'TOGGLE_OVERLAY' });
        return;
      } catch {
        // Fall through to opening groceries if tab could not be injected
      }
    }
  }
  await ext.tabs?.create({ url: 'https://www.tesco.com/groceries/en-GB' });
});
