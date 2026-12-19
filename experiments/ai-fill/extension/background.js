async function openPilot(tab) {
  if (tab.id == null) return;
  const url = chrome.runtime.getURL('index.html?pilot=' + tab.id);
  const open = (
    await chrome.runtime.getContexts({ contextTypes: [chrome.runtime.ContextType.TAB] })
  ).find((c) => c.documentUrl === url);
  if (open) await chrome.windows.update(open.windowId, { focused: true });
  else await chrome.windows.create({ url, type: 'popup', width: 690, height: 890 });
}
chrome.action.onClicked.addListener(openPilot);
