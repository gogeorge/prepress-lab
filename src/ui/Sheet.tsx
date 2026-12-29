import { useEffect, useRef, type ReactNode } from "react";
import { Out } from "./Out";

/** A modal: centred on a computer, a sheet from the bottom on a phone. */
export function Sheet({ title, wide = false, onClose, children }: { title: string; wide?: boolean; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    if (!d.open) d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog ref={ref} className={wide ? "sheet broad" : "sheet"} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => e.target === ref.current && onClose()}>
      <div className="sheet-body">
        <header className="sheet-head">
          <h2>{title}</h2>
          <Out name="Close" onClick={onClose} />
        </header>
        {children}
      </div>
    </dialog>
  );
}
