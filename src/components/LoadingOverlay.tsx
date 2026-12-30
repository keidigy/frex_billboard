export function LoadingOverlay({ inline = false }: { inline?: boolean }) {
  return (
    <div className={inline ? "loading-inline" : "loading-overlay"} role="status" aria-label="불러오는 중">
      <div className="loading-ring" aria-hidden="true">
        {Array.from({ length: 12 }, (_, i) => (
          <span key={i} style={{ transform: `rotate(${i * 30}deg)` }}>
            <i style={{ animationDelay: `${(i - 12) * 80}ms` }} />
          </span>
        ))}
      </div>
    </div>
  );
}
