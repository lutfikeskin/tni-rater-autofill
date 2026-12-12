// Coordinates, time and password checks used by the page observers.
const round = (n) => Math.round(n * 10) / 10;
// When an event happened, on the page's clock (wall-clock ms), not when this saw it (`at`: a
// moment given as wall-clock ms, as a document's navigation start).
const when = (e) => round(typeof e?.at === 'number' ? e.at : performance.timeOrigin + (typeof e?.timeStamp === 'number' && e.timeStamp > 0 ? e.timeStamp : performance.now()));
const num = (n) => (typeof n === 'number' && Number.isFinite(n) ? Math.round(n) : null);
const viewport = () => ({ w: num(window.innerWidth), h: num(window.innerHeight), dpr: window.devicePixelRatio ?? null });
const scroll = () => ({ x: num(window.scrollX), y: num(window.scrollY) });
const isPassword = (el) => String(el?.type ?? '').toLowerCase() === 'password';

export { isPassword, num, round, scroll, viewport, when };
