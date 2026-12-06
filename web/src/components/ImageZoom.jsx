// Zoom de fotos: roda do mouse amplia direto (sem clicar), arrastar move, duplo clique alterna.
// ZoomBox = zoom dentro do próprio quadro (pop-up do registro); ImageZoom = tela cheia.
import { useEffect, useRef, useState, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../ui.jsx';

const MIN = 1, MAX = 8, STEP = 1.25;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const FIT = { s: 1, x: 0, y: 0 };

/** Estado e gestos de zoom sobre um palco (stage) com um conteúdo (content) centralizado.
 *  Usado nas fotos e também no vídeo da infração. */
export function useZoom() {
  const stage = useRef(null);
  const content = useRef(null);
  const [v, setV] = useState(FIT);
  const [drag, setDrag] = useState(null);

  // limita o arraste para a foto não sair do quadro
  const bound = useCallback((n) => {
    if (n.s <= 1) return FIT;
    const S = stage.current?.getBoundingClientRect(), c = content.current;
    if (!S || !c) return n;
    const mx = Math.max(0, (n.s * c.offsetWidth - S.width) / 2);
    const my = Math.max(0, (n.s * c.offsetHeight - S.height) / 2);
    return { s: n.s, x: clamp(n.x, -mx, mx), y: clamp(n.y, -my, my) };
  }, []);

  // amplia mantendo fixo o ponto (px,py) relativo ao centro do palco
  const zoomAt = useCallback((factor, px = 0, py = 0) => {
    setV((o) => {
      const s = clamp(o.s * factor, MIN, MAX);
      const k = s / o.s;
      return bound({ s, x: px - (px - o.x) * k, y: py - (py - o.y) * k });
    });
  }, [bound]);

  const rel = (e) => {
    const r = stage.current.getBoundingClientRect();
    return [e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2];
  };

  useEffect(() => {
    const el = stage.current;
    if (!el) return undefined;
    const onWheel = (e) => { e.preventDefault(); zoomAt(e.deltaY < 0 ? STEP : 1 / STEP, ...rel(e)); };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  const handlers = {
    onPointerDown: (e) => {
      if (v.s === 1 || e.button !== 0 || e.target.closest('button,a')) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      setDrag({ x: e.clientX - v.x, y: e.clientY - v.y });
    },
    onPointerMove: (e) => { if (drag) setV((o) => bound({ ...o, x: e.clientX - drag.x, y: e.clientY - drag.y })); },
    onPointerUp: () => setDrag(null),
    onPointerCancel: () => setDrag(null),
    onDoubleClick: (e) => { if (e.target.closest('button,a')) return; v.s > 1 ? setV(FIT) : zoomAt(2.5, ...rel(e)); },
  };
  const cursor = v.s > 1 ? (drag ? 'grabbing' : 'grab') : 'zoomin';
  const style = { transform: `translate(${v.x}px, ${v.y}px) scale(${v.s})`, transition: drag ? 'none' : 'transform .12s ease-out' };
  return { stage, content, v, setV, zoomAt, handlers, cursor, style, reset: () => setV(FIT) };
}

/** Áreas ocultadas por cima da foto (borrão só na tela: o arquivo original não muda). */
export function Tarjas({ tarjas, desenhar, onRemover }) {
  return (tarjas || []).map((t, i) => (
    <span key={`${i}-${t.x}-${t.y}`} className={`tarja ${desenhar ? 'ed' : ''}`} style={{ left: `${t.x * 100}%`, top: `${t.y * 100}%`, width: `${t.w * 100}%`, height: `${t.h * 100}%` }}>
      {desenhar && onRemover && <button type="button" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onRemover(i); }} title="Tirar esta área">✕</button>}
    </span>
  ));
}

/** Arrastar sobre a foto marca um retângulo (em fração da foto, 0 a 1). Funciona com a foto ampliada. */
function useDesenho(imgRef, onNova) {
  const [r, setR] = useState(null); // retângulo sendo desenhado
  const ini = useRef(null);
  const pos = (e) => {
    const b = imgRef.current.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)), Math.min(1, Math.max(0, (e.clientY - b.top) / b.height))];
  };
  const handlers = {
    onPointerDown: (e) => { if (e.button !== 0 || e.target.closest('button')) return; e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); ini.current = pos(e); setR(null); },
    onPointerMove: (e) => {
      if (!ini.current) return;
      const [x, y] = pos(e), [x0, y0] = ini.current;
      setR({ x: Math.min(x, x0), y: Math.min(y, y0), w: Math.abs(x - x0), h: Math.abs(y - y0) });
    },
    onPointerUp: () => { if (r && r.w > 0.01 && r.h > 0.01) onNova(r); ini.current = null; setR(null); },
    onPointerCancel: () => { ini.current = null; setR(null); },
  };
  return { r, handlers };
}

/**
 * Foto com zoom dentro do próprio quadro.
 * filtro = ajuste de imagem só na tela (brilho, contraste…). tarjas = áreas ocultadas (borrão).
 * desenhar = modo "Ocultar área": arrastar marca uma área nova (onNovaTarja) em vez de mover a foto.
 */
export function ZoomBox({ src, alt, bbox, onFull, filtro, tarjas, desenhar, onNovaTarja, onRemoverTarja }) {
  const z = useZoom();
  const img = useRef(null);
  const d = useDesenho(img, (r) => onNovaTarja?.(r));
  useEffect(() => z.setV(FIT), [src]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={z.stage} className={`zbox ${desenhar ? 'desenhando' : z.cursor}`} {...(desenhar ? { ...d.handlers, onDoubleClick: undefined } : z.handlers)}>
      <div ref={z.content} className="zbox-in" style={z.style}>
        <img ref={img} src={src} alt={alt} draggable={false} style={filtro ? { filter: filtro } : undefined} />
        {bbox && <span className="bbox" style={{ ...bbox, borderWidth: 2 / z.v.s }} />}
        <Tarjas tarjas={tarjas} desenhar={desenhar} onRemover={onRemoverTarja} />
        {d.r && <span className="tarja nova" style={{ left: `${d.r.x * 100}%`, top: `${d.r.y * 100}%`, width: `${d.r.w * 100}%`, height: `${d.r.h * 100}%` }} />}
      </div>
      {desenhar && <span className="zbox-dica">Arraste sobre o motorista ou o passageiro para ocultar · ✕ tira a área</span>}
      <div className="zbox-ctl">
        {z.v.s > 1 ? (
          <>
            <span>{Math.round(z.v.s * 100)}%</span>
            <button onClick={z.reset} title="Voltar ao tamanho original (duplo clique)">Ajustar</button>
          </>
        ) : <span className="hint">Role para ampliar</span>}
        {onFull && <button onClick={onFull} title="Tela cheia (Z)"><Icon n="zoom" />Tela cheia</button>}
      </div>
    </div>
  );
}

/** Visualizador em tela cheia. ← → alterna entre as fotos do registro. */
export default function ImageZoom({ imagens, start = 0, onClose }) {
  const [idx, setIdx] = useState(start);
  const z = useZoom();
  const img = imagens[idx];
  const { setV, zoomAt } = z;

  useEffect(() => setV(FIT), [idx, setV]);

  useEffect(() => {
    const k = (e) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === '+' || e.key === '=') zoomAt(STEP);
      else if (e.key === '-') zoomAt(1 / STEP);
      else if (e.key === '0') setV(FIT);
      else if (e.key === 'ArrowLeft') setIdx((i) => Math.max(0, i - 1));
      else if (e.key === 'ArrowRight') setIdx((i) => Math.min(imagens.length - 1, i + 1));
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose, zoomAt, setV, imagens.length]);

  return createPortal(
    <div className="zv">
      <div className="zv-bar">
        <span className="zv-t">{img.label}{imagens.length > 1 && <small>{idx + 1} de {imagens.length}</small>}</span>
        <div className="zv-ctl">
          <button onClick={() => zoomAt(1 / STEP)} disabled={z.v.s <= MIN} title="Diminuir (−)">−</button>
          <span className="zv-pct">{Math.round(z.v.s * 100)}%</span>
          <button onClick={() => zoomAt(STEP)} disabled={z.v.s >= MAX} title="Aumentar (+)">+</button>
          <button className="txt" onClick={z.reset} disabled={z.v.s === 1} title="Ajustar à tela (0)">Ajustar</button>
          <a className="txt" href={img.src} target="_blank" rel="noreferrer" title="Abrir original em nova aba">Original</a>
          <button onClick={onClose} title="Fechar (Esc)" aria-label="Fechar">✕</button>
        </div>
      </div>
      <div ref={z.stage} className={`zv-stage ${z.cursor}`} {...z.handlers}
        onMouseDown={(e) => { if (e.target === e.currentTarget && z.v.s === 1) onClose(); }}>
        <div ref={z.content} className="zv-img" style={z.style}>
          <img src={img.src} alt={img.label} draggable={false} style={img.filtro ? { filter: img.filtro } : undefined} />
          {img.bbox && <span className="bbox" style={{ ...img.bbox, borderWidth: 2 / z.v.s }} />}
          <Tarjas tarjas={img.tarjas} />
        </div>
        {imagens.length > 1 && (
          <>
            <button className="navarrow l" disabled={idx === 0} onClick={() => setIdx(idx - 1)} title="Foto anterior (←)"><Icon n="chevL" /></button>
            <button className="navarrow r" disabled={idx === imagens.length - 1} onClick={() => setIdx(idx + 1)} title="Próxima foto (→)"><Icon n="chevR" /></button>
          </>
        )}
      </div>
      <div className="zv-hint">Roda do mouse ou duplo clique para ampliar · arraste para mover · Esc para fechar</div>
    </div>,
    document.body,
  );
}
