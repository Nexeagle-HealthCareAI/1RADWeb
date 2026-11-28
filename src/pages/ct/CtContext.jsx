import { useCallback, useRef, useState } from 'react';
import { CtCtx } from './ctHooks';

/** Small toasts with an optional action (e.g. Undo). */
function useToasts() {
  const [toasts, setToasts] = useState([]);
  const seq = useRef(0);
  const dismiss = useCallback((id) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const toast = useCallback((text, { tone = 'info', action, ms = 4000 } = {}) => {
    const id = ++seq.current;
    setToasts((t) => [...t.slice(-1), { id, text, tone, action }]);
    window.setTimeout(() => dismiss(id), ms);
    return id;
  }, [dismiss]);
  return { toasts, toast, dismiss };
}

export function CtProvider({ value, children }) {
  const { toasts, toast, dismiss } = useToasts();
  return (
    <CtCtx.Provider value={{ ...value, toast }}>
      {children}
      <div className="ct-toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`ct-toast ${t.tone}`}>
            <span>{t.text}</span>
            {t.action && (
              <button type="button" onClick={() => { t.action.run(); dismiss(t.id); }}>{t.action.label}</button>
            )}
            <button type="button" className="ct-toast-x" aria-label="Dismiss" onClick={() => dismiss(t.id)}>×</button>
          </div>
        ))}
      </div>
    </CtCtx.Provider>
  );
}
