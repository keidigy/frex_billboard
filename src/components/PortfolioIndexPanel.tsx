"use client";

import { useCallback, useEffect, useState } from "react";
import dynamic from "next/dynamic";
import type { PortfolioIndexPoint } from "@/lib/portfolio";
import { LoadingOverlay } from "./LoadingOverlay";

const PortfolioChart = dynamic(() => import("./PortfolioChart"), {
  ssr: false,
  loading: () => <LoadingOverlay inline />,
});

export function PortfolioIndexPanel({ value }: { value: number; }) {
  const [open, setOpen] = useState(false);
  const [series, setSeries] = useState<PortfolioIndexPoint[] | null>(null);
  const [failed, setFailed] = useState(false);
  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setFailed(false);
    setSeries(null);
    fetch("/api/portfolio", { signal: controller.signal, cache: "no-store" })
      .then(response => {
        if (!response.ok) throw new Error("NPI unavailable");
        return response.json();
      })
      .then(values => {
        if (!controller.signal.aborted) setSeries(values);
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    const previousOverflow = document.body.style.overflow;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", closeOnEscape, true);
    return () => {
      controller.abort();
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape, true);
    };
  }, [close, open]);

  return (
    <>
      <button
        className="index-box index-box-button"
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <span>Normalized Portfolio Index</span>
        <strong>{value.toFixed(2)}</strong>
        <small>동일 비중 1000 · 리밸런싱 반영</small>
      </button>
      {open ? (
        <div className="npi-overlay" role="presentation" onClick={close}>
          <section
            className="npi-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="npi-dialog-title"
            onClick={(event) => {
              event.stopPropagation();
              close();
            }}
          >
            <div className="npi-dialog-head">
              <div>
                <p className="eyebrow">Normalized Portfolio Index</p>
                <h2 id="npi-dialog-title">NPI 추이</h2>
              </div>
              <strong>{value.toFixed(2)}</strong>
              <button
                className="npi-close"
                type="button"
                aria-label="NPI 추이 닫기"
                onClick={close}
                autoFocus
              >
                ×
              </button>
            </div>
            {series ? <PortfolioChart points={series} /> : (
              failed ? <p role="alert">추이를 불러오지 못했습니다. 다시 열어 주세요.</p> : <LoadingOverlay inline />
            )}
          </section>
        </div>
      ) : null}
    </>
  );
}
