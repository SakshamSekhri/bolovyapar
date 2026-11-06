export async function registerCallNotifications(_token: string, _onCall: (id: string, kind: string) => void) {
  void _token; void _onCall;
  return () => {};
}

export async function unregisterCallNotifications(_token: string) { void _token; }
