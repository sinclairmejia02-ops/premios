// Funciones compartidas por todas las páginas
const CFG = window.PREMIOS_CONFIG;
const sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false }
});
const QS = new URLSearchParams(location.search);
const CODIGO = (QS.get('j') || CFG.CODIGO_JUEGO).trim();

// ---------- Hora del servidor (para que el temporizador sea igual en todos los celulares)
let OFFSET_MS = 0;
async function sincronizarHora() {
  try {
    const t0 = Date.now();
    const { data, error } = await sb.rpc('premios_ahora');
    const t1 = Date.now();
    if (!error && data) OFFSET_MS = new Date(data).getTime() - (t0 + t1) / 2;
  } catch (e) { /* se usa la hora del dispositivo */ }
}
function ahoraMs() { return Date.now() + OFFSET_MS; }
function segundosRestantes(j) {
  if (!j || !j.ronda_inicio) return 0;
  const fin = new Date(j.ronda_inicio).getTime() + j.ronda_segundos * 1000;
  return Math.max(0, Math.ceil((fin - ahoraMs()) / 1000));
}

// ---------- Utilidades
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function logoHTML(extra) {
  return `<span class="logo ${extra || ''}"><img src="${esc(CFG.LOGO_URL)}" alt="Claro" onerror="this.parentNode.innerHTML='<span class=&quot;logo-texto&quot;>claro</span>'"></span>`;
}
function ponerLogos() {
  document.querySelectorAll('.js-logo').forEach(el => { el.innerHTML = logoHTML(); });
}
async function rpc(fn, args) {
  const { data, error } = await sb.rpc(fn, args || {});
  if (error) throw error;
  return data;
}
const MENSAJES = {
  NOMBRE_DUPLICADO: 'Ese nombre ya está registrado. Si es usted y cambió de celular, pida a la presentadora que lo libere, o escriba su nombre de otra forma.',
  NOMBRE_INVALIDO: 'Escriba un nombre de 2 a 40 caracteres.',
  JUEGO_NO_EXISTE: 'Este código no corresponde a ningún juego. Verifique el QR.',
  JUEGO_TERMINADO: 'Los premios ya terminaron.',
  SALA_LLENA: 'La sala está llena.',
  VOTACION_CERRADA: 'La votación ya se cerró.',
  TIEMPO_AGOTADO: 'Se acabó el tiempo para votar.',
  AUTOVOTO: 'No puede votar por usted mismo.',
  YA_VOTASTE: 'Ya votó en esta categoría.',
  CANDIDATO_INVALIDO: 'Esa persona no está nominada en esta ronda.',
  JUGADOR_INVALIDO: 'Su sesión ya no es válida. Vuelva a ingresar.',
  PIN_INVALIDO: 'El enlace del panel no es válido.',
  POCOS_JUGADORES: 'Se necesitan al menos 2 participantes conectados para votar.',
  SIN_VOTOS: 'Nadie votó en esta categoría. Puede repetirla con el botón "Repetir votación".',
  ESTADO_INVALIDO: 'Esa acción no corresponde al momento actual. La pantalla se actualizará.',
  CATEGORIA_INVALIDA: 'Esa categoría no existe.'
};
function codigoError(e) {
  const m = (e && (e.message || e.details || String(e))) || '';
  return Object.keys(MENSAJES).find(k => m.includes(k)) || null;
}
function mensajeError(e) {
  const k = codigoError(e);
  if (k) return MENSAJES[k];
  const m = (e && e.message) || '';
  if (/fetch|network|Failed/i.test(m)) return 'Sin conexión con el servidor. Revise su internet e intente de nuevo.';
  return 'Ocurrió un error. Intente de nuevo.';
}

// ---------- Lectura de datos
async function cargarJuego() {
  const { data, error } = await sb.from('premios_juegos').select('*').eq('codigo', CODIGO).maybeSingle();
  if (error) throw error;
  return data;
}
async function cargarJugadores(juegoId) {
  const { data, error } = await sb.from('premios_jugadores')
    .select('id,nombre,activo,creado').eq('juego_id', juegoId).eq('activo', true).order('creado');
  if (error) throw error;
  return data || [];
}
async function cargarCategorias(juegoId) {
  const { data, error } = await sb.from('premios_categorias').select('*').eq('juego_id', juegoId).order('orden');
  if (error) throw error;
  return data || [];
}
async function cargarGanadores(juegoId) {
  const { data, error } = await sb.from('premios_ganadores').select('*').eq('juego_id', juegoId).order('categoria_orden');
  if (error) throw error;
  return data || [];
}

// Tiempo real + respaldo por sondeo cada 3 s (por si la red bloquea el tiempo real)
function suscribir(juegoId, alCambiar) {
  let espera = null;
  const disparar = () => { clearTimeout(espera); espera = setTimeout(alCambiar, 120); };
  try {
    sb.channel('premios-' + juegoId + '-' + Math.random().toString(36).slice(2))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'premios_juegos', filter: 'id=eq.' + juegoId }, disparar)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'premios_jugadores', filter: 'juego_id=eq.' + juegoId }, disparar)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'premios_ganadores', filter: 'juego_id=eq.' + juegoId }, disparar)
      .subscribe();
  } catch (e) { console.warn('Tiempo real no disponible', e); }
  setInterval(alCambiar, 3000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) alCambiar(); });
}

// ---------- Elementos visuales
function categoriaDe(categorias, orden) {
  return categorias.find(c => c.orden === orden) || { orden, emoji: '🏆', nombre: 'Categoría', descripcion: '' };
}
function graficoHTML(resultados, ganadorId) {
  if (!resultados || !resultados.length) return '';
  const max = Math.max(...resultados.map(r => r.votos), 1);
  return `<div class="grafico">${resultados.map(r => `
    <div class="g-fila ${r.jugador_id === ganadorId ? 'g-ganador' : ''}">
      <span class="g-nombre">${esc(r.nombre)}</span>
      <span class="g-barra"><span style="width:${Math.round(100 * r.votos / max)}%"></span></span>
      <span class="g-votos">${r.votos}</span>
    </div>`).join('')}</div>`;
}
function progresoHTML(votos, total) {
  const pct = total ? Math.min(100, Math.round(100 * votos / total)) : 0;
  return `<div class="progreso">
      <div class="progreso-num"><strong>${votos}</strong> de ${total} ya votaron</div>
      <div class="progreso-barra"><span style="width:${pct}%"></span></div>
    </div>`;
}
function diplomaURL(orden) {
  return `diplomas.html?j=${encodeURIComponent(CODIGO)}&c=${orden}`;
}
function salonHTML(categorias, ganadores, conDiplomas) {
  return `<ol class="salon">${categorias.map(c => {
    const g = ganadores.find(x => x.categoria_orden === c.orden);
    return `<li>
      <span class="salon-emoji">${esc(c.emoji)}</span>
      <span class="salon-texto"><span class="salon-cat">${esc(c.nombre)}</span>
      <span class="salon-ganador">${g ? esc(g.nombre) : '<em>Sin ganador</em>'}</span></span>
      ${g && conDiplomas ? `<a class="btn-mini" href="${diplomaURL(c.orden)}" target="_blank" rel="noopener">Diploma</a>` : ''}
    </li>`;
  }).join('')}</ol>`;
}
let ultimaCelebracion = null;
function celebrar(clave) {
  if (clave != null && ultimaCelebracion === clave) return;
  ultimaCelebracion = clave;
  if (!window.confetti) return;
  const colores = ['#DA291C', '#C9A227', '#ffffff', '#1D9E75'];
  confetti({ particleCount: 140, spread: 90, origin: { y: 0.55 }, colors: colores });
  setTimeout(() => confetti({ particleCount: 80, angle: 60, spread: 70, origin: { x: 0 }, colors: colores }), 350);
  setTimeout(() => confetti({ particleCount: 80, angle: 120, spread: 70, origin: { x: 1 }, colors: colores }), 550);
}
function mostrarError(texto) {
  const app = document.getElementById('app');
  app.innerHTML = `<section class="tarjeta centro"><div class="icono-grande">⚠️</div><p>${esc(texto)}</p>
    <button class="btn-secundario" onclick="location.reload()">Reintentar</button></section>`;
}
function urlJugador() {
  const base = location.href.split('?')[0].replace(/(admin|diplomas|index)\.html$/, '');
  return base + 'index.html?j=' + encodeURIComponent(CODIGO);
}
function dibujarQR(el, texto, tam) {
  el.innerHTML = '';
  if (window.QRCode) {
    new QRCode(el, { text: texto, width: tam, height: tam, colorDark: '#1a1a1a', colorLight: '#ffffff', correctLevel: QRCode.CorrectLevel.M });
  } else {
    el.textContent = texto;
  }
}
document.addEventListener('DOMContentLoaded', ponerLogos);
