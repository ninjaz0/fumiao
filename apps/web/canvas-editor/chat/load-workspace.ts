export function loadChatWorkspace(
  loadConfig: () => Promise<void>,
  loadHistory: () => Promise<void>,
  inline?: boolean,
) {
  const config = loadConfig();
  const history = loadHistory();
  return Promise.all([config, inline ? history : history.catch(() => {})]);
}
