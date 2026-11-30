// AuthRow.tsx — API key input + Connect/Disconnect/Reconnect (vanilla
// static/index.html L1250-1254 markup + L2988-2994 / L3595-3601 semantics).
//
// - Input type=password, placeholder "API key", Enter connects when
//   OFFLINE/CONNECTING (vanilla L2992-2993: Enter only when not
//   connected/connecting).
// - The key itself is persisted by the hook (storage.ts sessionStorage
//   'hookview_api_key' on connect) — this component never touches storage.
// - Buttons are state-driven: OFFLINE → Connect; CONNECTING → both disabled
//   (reconnect pending); LIVE → Disconnect.
// - A live 403 (hook.authError) shows an inline error hint; it clears when
//   the stream reconnects or the user reconnects (the hook clears it on
//   startStream, L618).

import { useState } from 'react';
import type { LogStreamState } from '../hooks/useLogStream';

export function AuthRow({ hook }: { hook: LogStreamState }) {
  const [keyInput, setKeyInput] = useState(hook.apiKey);

  // Keep the input in step with the hook's key (restored on mount, or after
  // a successful reconnect) without clobbering what the user is typing.
  if (hook.apiKey && !keyInput) setKeyInput(hook.apiKey);

  const connect = () => {
    const k = keyInput.trim();
    if (!k) return;
    hook.connect(k);
  };

  const live = hook.status === 'LIVE';

  return (
    <div className="auth-row">
      <label className="auth-label" htmlFor="hv-api-key">
        API key
      </label>
      <input
        id="hv-api-key"
        type="password"
        className="input input-medium"
        placeholder="API key"
        spellCheck={false}
        autoComplete="off"
        value={keyInput}
        onChange={(e) => setKeyInput(e.target.value)}
        onKeyDown={(e) => {
          // Vanilla L2992-2993: Enter connects only when not already
          // connected/connecting.
          if (e.key === 'Enter' && !live) connect();
        }}
      />
      {hook.authError && (
        <span className="auth-hint" role="alert">
          Invalid API key
        </span>
      )}
      <button type="button" className="btn btn-primary" disabled={live} onClick={connect}>
        Connect
      </button>
      <button type="button" className="btn btn-neutral" disabled={!live} onClick={hook.disconnect}>
        Disconnect
      </button>
      <button
        type="button"
        className="btn btn-neutral"
        disabled={live || !hook.apiKey}
        onClick={hook.reconnect}
      >
        Reconnect
      </button>
    </div>
  );
}
