/** A round button with a cross: the way out of a screen or a sheet. */
export const Out = ({ name, onClick }: { name: string; onClick: () => void }) => (
  <button type="button" className="round" aria-label={name} title={name} onClick={onClick}>
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
  </button>
);
