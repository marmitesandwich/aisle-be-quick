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
  tabs?: {
    sendMessage: (tabId: number, message: unknown) => Promise<unknown>;
    create: (props: { url: string }) => Promise<unknown>;
  };
}

const ext = ((globalThis as Record<string, unknown>).browser ??
  (globalThis as Record<string, unknown>).chrome) as WebExtApi | undefined;

ext?.action?.onClicked?.addListener(async (tab) => {
  if (tab.id !== undefined && tab.url?.startsWith('https://www.tesco.com/')) {
    try {
      await ext.tabs?.sendMessage(tab.id, { type: 'TOGGLE_OVERLAY' });
      return;
    } catch {
      // Content script might not be loaded yet on a fresh page; open groceries
    }
  }
  await ext.tabs?.create({ url: 'https://www.tesco.com/groceries/en-GB' });
});
