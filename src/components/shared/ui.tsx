'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { Loader2 } from '@/components/shared/icons';

export function Spinner({ className = '' }: { className?: string }) {
  return <Loader2 className={`${className} bx-spin`} />;
}

export function Alert({ tone, children }: { tone: 'error' | 'ok' | 'warn' | 'info'; children: ReactNode }) {
  const styles: Record<string, string> = {
    error: 'alert-danger',
    ok: 'alert-success',
    warn: 'alert-warning',
    info: 'alert-info',
  };
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={`alert ${styles[tone]} mb-0 py-2 px-3`}>
      {children}
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = 'md',
  side = false,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  side?: boolean;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const titleId = useRef(`modal-title-${Math.random().toString(36).slice(2, 8)}`);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    const focusables = () =>
      panel
        ? Array.from(panel.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')).filter(
            (el) => el.offsetParent !== null || el === document.activeElement,
          )
        : [];
    const timer = window.setTimeout(() => {
      (headingRef.current ?? focusables()[0] ?? panel)?.focus();
    }, 20);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
        return;
      }
      if (e.key === 'Tab') {
        const list = focusables();
        if (list.length === 0) return;
        const first = list[0];
        const last = list[list.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
      previouslyFocused?.focus?.();
    };
  }, [open]);

  if (!open) return null;
  const sizeClass = size === 'sm' ? 'modal-sm' : size === 'lg' ? 'modal-lg' : size === 'xl' ? 'modal-xl' : '';

  return (
    <>
      <div className="modal fade show d-block" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
        <div
          ref={panelRef}
          className={`modal-dialog ${side ? 'app-drawer' : sizeClass} ${side ? '' : 'modal-dialog-centered modal-dialog-scrollable'}`}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId.current}
          tabIndex={-1}
          style={side ? { height: '100%', marginTop: 0, marginBottom: 0 } : undefined}
        >
          <div className="modal-content" style={side ? { minHeight: '100%', borderRadius: 0 } : undefined}>
            <div className="modal-header">
              <div>
                <h2 ref={headingRef} tabIndex={-1} id={titleId.current} className="modal-title h5 mb-0 outline-none">
                  {title}
                </h2>
                {description ? <p className="mb-0 mt-1 small text-muted">{description}</p> : null}
              </div>
              <button type="button" onClick={onClose} className="btn-close" aria-label="Tutup panel" />
            </div>
            <div className="modal-body">{children}</div>
            {footer ? <div className="modal-footer">{footer}</div> : null}
          </div>
        </div>
      </div>
      <div className="modal-backdrop fade show" onClick={onClose} aria-hidden="true" />
    </>
  );
}
