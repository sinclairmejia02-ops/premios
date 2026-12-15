// Panel de la presentadora
(function () {
  const KEY_CLAVE = 'premios_clave_' + CODIGO;
  const app = document.getElementById('app');
  const st = { juego: null, jugadores: [], categorias: [], ganadores: [] };
  let pin = null;
  let ocupado = false;
  let firmaPrevia = '';
  let rondaCerrando = -1;

  // La clave llega en el enlace secreto: admin.html?clave=...
  pin = (QS.get('clave') || '').trim();
  if (pin) { try { localStorage.setItem(KEY_CLAVE, pin); } catch (e) {} }
  else { try { pin = localStorage.getItem(KEY_CLAVE) || ''; } catch (e) {} }

  function aviso(texto) {
    const t = document.createElement('div');
    t.className = 'toast'; t.setAttribute('role', 'status'); t.textContent = texto;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 4200);
  }

  async function iniciar() {
    await sincronizarHora();
    try { st.juego = await cargarJuego(); }
    catch (e) { return mostrarError('No se pudo conectar con el servidor. Revise su conexión e intente de nuevo.'); }
    if (!st.juego) return mostrarError('El juego "' + CODIGO + '" no existe. Verifique que el script SQL se haya ejecutado en Supabase.');
    st.categorias = await cargarCategorias(st.juego.id).catch(() => []);
    if (!pin) return renderSinAcceso('Para controlar los premios, abra el panel con el enlace secreto que le enviaron.');
    try { await rpc('premios_admin_login', { p_codigo: CODIGO, p_pin: pin }); }
    catch (e) {
      if (codigoError(e) === 'PIN_INVALIDO') {
        try { localStorage.removeItem(KEY_CLAVE); } catch (x) {}
        return renderSinAcceso('Este enlace del panel no es válido. Verifique que lo abrió completo, tal como se lo enviaron.');
      }
      return mostrarError('No se pudo conectar con el servidor. Revise su conexión e intente de nuevo.');
    }
    arrancar();
  }

  // ---------- Sin enlace secreto
  function renderSinAcceso(texto) {
    app.innerHTML = `
      <section class="tarjeta centro">
        <div class="icono-grande">🔐</div>
        <h2>Panel de la presentadora</h2>
        <p class="sub">${esc(texto)}</p>
      </section>`;
  }

  // ---------- Estructura del panel
  function arrancar() {
    const enlace = urlJugador();
    const pantalla = enlace + '&pantalla=1';
    const textoWa = `🏆 *${CFG.TITULO} · ${CFG.SUBTITULO}*\n\nIngrese aquí desde su celular y escriba su nombre para votar:\n${enlace}`;
    app.innerHTML = `
      <section class="tarjeta" id="control"></section>

      <section class="tarjeta">
        <h3>Invitar a los gerentes</h3>
        <div class="admin-invitar">
          <div class="qr-caja" id="qr"></div>
          <div>
            <p style="margin:0 0 6px;font-size:14px">Envíe el QR o el enlace. Al abrirlo, cada gerente escribe su nombre.</p>
            <div class="url-corta">${esc(enlace)}</div>
            <div class="fila" style="margin-top:6px">
              <button class="btn-secundario" id="btn-copiar">Copiar enlace</button>
              <a class="btn-secundario" href="https://wa.me/?text=${encodeURIComponent(textoWa)}" target="_blank" rel="noopener">Enviar por WhatsApp</a>
            </div>
            <a class="btn-mini" style="display:inline-block;margin-top:10px" href="${esc(pantalla)}" target="_blank" rel="noopener">Abrir vista de pantalla (opcional)</a>
          </div>
        </div>
      </section>

      <section class="tarjeta"><h3>Categorías</h3><ul class="lista-admin" id="categorias"></ul></section>
      <section class="tarjeta"><h3 id="tit-part">Participantes</h3><ul class="lista-admin" id="participantes"></ul></section>

      <section class="tarjeta">
        <h3>Diplomas</h3>
        <div class="fila">
          <a class="btn-secundario" href="diplomas.html?j=${encodeURIComponent(CODIGO)}&todos=1" target="_blank" rel="noopener">Diplomas de los ganadores</a>
          <a class="btn-secundario" href="diplomas.html?j=${encodeURIComponent(CODIGO)}&blanco=1" target="_blank" rel="noopener">Diplomas en blanco (imprimir)</a>
        </div>
      </section>

      <section class="tarjeta">
        <h3>Zona de pruebas</h3>
        <p class="nota" style="margin-top:0">Use "Reiniciar todo" después de practicar: borra participantes, votos y ganadores.</p>
        <button class="btn-secundario peligro" id="btn-reiniciar">Reiniciar todo</button>
      </section>`;
    dibujarQR(document.getElementById('qr'), enlace, 170);
    document.getElementById('btn-copiar').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(enlace); aviso('Enlace copiado'); }
      catch (e) { prompt('Copie el enlace:', enlace); }
    });
    document.getElementById('btn-reiniciar').addEventListener('click', () => {
      accion('premios_admin_reiniciar', {}, '¿Reiniciar todo? Se borrarán participantes, votos y ganadores. Esta acción no se puede deshacer.');
    });
    app.addEventListener('click', alClic);
    refrescar(true);
    suscribir(st.juego.id, () => refrescar());
    setInterval(tick, 250);
  }

  let refrescando = false, pendiente = false, pendienteForzar = false;
  async function refrescar(forzar) {
    if (refrescando) { pendiente = true; pendienteForzar = pendienteForzar || !!forzar; return; }
    refrescando = true;
    try {
      const [juego, jugadores, ganadores] = await Promise.all([
        cargarJuego(), cargarJugadores(st.juego.id), cargarGanadores(st.juego.id)
      ]);
      if (juego) st.juego = juego;
      st.jugadores = jugadores; st.ganadores = ganadores;
      const j = st.juego;
      const firma = [j.estado, j.ronda, j.votos_ronda, j.categoria_actual, j.ganador_id, (j.candidatos || []).join(','),
        jugadores.map(p => p.id + p.nombre).join(','), ganadores.map(g => g.categoria_orden + g.nombre).join(',')].join('|');
      if (forzar || firma !== firmaPrevia) {
        renderControl(); renderCategorias(); renderParticipantes();
        firmaPrevia = firma;
      }
    } catch (e) { console.warn(e); }
    finally {
      refrescando = false;
      if (pendiente) { const f = pendienteForzar; pendiente = false; pendienteForzar = false; refrescar(f); }
    }
  }

  async function accion(fn, args, confirmar) {
    if (ocupado) return;
    if (confirmar && !window.confirm(confirmar)) return;
    ocupado = true;
    document.querySelectorAll('#control button, #categorias button, #participantes button').forEach(b => { b.disabled = true; });
    try {
      await rpc(fn, Object.assign({ p_codigo: CODIGO, p_pin: pin }, args || {}));
    } catch (e) {
      if (codigoError(e) === 'PIN_INVALIDO') { try { localStorage.removeItem(KEY_CLAVE); } catch (x) {} return renderSinAcceso('El enlace del panel ya no es válido. Ábralo de nuevo desde el mensaje original.'); }
      aviso(mensajeError(e));
    } finally {
      ocupado = false;
      await refrescar(true);
    }
  }

  function alClic(ev) {
    const b = ev.target.closest('[data-accion]');
    if (!b) return;
    const a = b.dataset.accion;
    const id = b.dataset.id;
    const orden = b.dataset.orden ? parseInt(b.dataset.orden, 10) : null;
    if (a === 'iniciar') {
      const ya = st.ganadores.find(g => g.categoria_orden === orden);
      accion('premios_admin_iniciar', { p_orden: orden }, ya ? `Esta categoría ya tiene ganador (${ya.nombre}). ¿Repetir la votación?` : null);
    }
    if (a === 'cerrar') accion('premios_admin_cerrar', {}, '¿Cerrar la votación ahora?');
    if (a === 'revelar') accion('premios_admin_revelar');
    if (a === 'desempate') accion('premios_admin_desempate');
    if (a === 'elegir') accion('premios_admin_elegir', { p_jugador: id }, `¿Declarar ganador a ${b.dataset.nombre}?`);
    if (a === 'final') accion('premios_admin_final', {}, '¿Terminar y mostrar el Salón de la Fama a todos?');
    if (a === 'renombrar') {
      const nuevo = window.prompt('Nuevo nombre:', b.dataset.nombre);
      if (nuevo && nuevo.trim() && nuevo.trim() !== b.dataset.nombre) accion('premios_admin_renombrar', { p_jugador: id, p_nombre: nuevo.trim() });
    }
    if (a === 'quitar') accion('premios_admin_quitar', { p_jugador: id }, `¿Quitar a ${b.dataset.nombre} de la sala? Podrá volver a ingresar con el QR.`);
  }

  function siguientePendiente() {
    return st.categorias.find(c => !st.ganadores.some(g => g.categoria_orden === c.orden));
  }
  function botonIniciar(c, texto) {
    return `<button class="btn-primario" data-accion="iniciar" data-orden="${c.orden}">▶ ${esc(texto)} ${esc(c.emoji)} ${esc(c.nombre)}</button>`;
  }

  // ---------- Control principal
  function renderControl() {
    const el = document.getElementById('control');
    const j = st.juego;
    const n = st.jugadores.length;
    const c = j.categoria_actual ? categoriaDe(st.categorias, j.categoria_actual) : null;
    const sig = siguientePendiente();
    const estados = { lobby: 'Sala abierta', votando: 'Votando', cerrada: 'Votación cerrada', revelado: 'Ganador revelado', empate: 'Empate', empate_final: 'Empate en el desempate', final: 'Terminado' };
    let html = `<div class="cab-votacion"><span class="estado-chip">${estados[j.estado] || j.estado}</span><span>${n} ${n === 1 ? 'conectado' : 'conectados'}</span></div>`;
    const titCat = c ? `<div class="centro" style="margin-top:10px"><div class="cat-emoji">${esc(c.emoji)}</div><div class="cat-nombre">${esc(c.nombre)}</div>
      <p class="cat-desc">Categoría ${c.orden} de ${st.categorias.length}${j.es_desempate ? ' · <span class="badge-desempate">Desempate</span>' : ''}</p></div>` : '';

    if (j.estado === 'lobby') {
      html += `<div class="centro" style="margin-top:10px"><div class="icono-grande">🎄</div><h2>Sala abierta</h2>
        <p class="sub">Comparta el QR. Cuando estén todos, inicie la primera categoría.</p></div>
        ${n < 2 ? '<div class="aviso">Se necesitan al menos 2 participantes conectados para empezar.</div>' : ''}
        ${sig ? botonIniciar(sig, 'Iniciar:') : ''}
        <div class="guion">Sugerencia: "¡Bienvenidos a los Premios Gerenciales! Cada uno vota desde su celular; tienen 45 segundos por categoría y no se vale votar por uno mismo."</div>`;
    } else if (j.estado === 'votando') {
      html += titCat + `<div class="centro"><span class="reloj" id="reloj">${segundosRestantes(j)} s</span></div>
        <div class="barra-tiempo"><span id="barra-tiempo" style="width:100%"></span></div>
        ${progresoHTML(j.votos_ronda, n)}
        <p class="nota">La votación se cierra sola cuando votan todos o se acaba el tiempo.</p>
        <button class="btn-secundario" data-accion="cerrar">Cerrar votación ahora</button>`;
    } else if (j.estado === 'cerrada') {
      html += titCat + `<div class="centro"><div class="tambor">🥁</div><p class="contador">${j.votos_ronda} votos recibidos</p></div>
        <div class="guion">Diga: "Y el premio a ${esc(c ? c.nombre : '')} es para…" y pulse Revelar.</div>
        <button class="btn-primario" data-accion="revelar">✨ Revelar ganador</button>
        ${c ? `<button class="btn-secundario" data-accion="iniciar" data-orden="${c.orden}">Repetir votación</button>` : ''}`;
    } else if (j.estado === 'revelado') {
      const g = st.ganadores.find(x => x.categoria_orden === j.categoria_actual);
      html += titCat + `<div class="centro"><p class="premio-para">Ganador</p><div class="ganador-nombre">${esc(g ? g.nombre : '')}</div>
        ${graficoHTML(j.resultados, j.ganador_id)}
        <a class="btn-mini" href="${diplomaURL(j.categoria_actual)}" target="_blank" rel="noopener">Abrir diploma</a></div>
        ${sig ? botonIniciar(sig, 'Siguiente:') : `<button class="btn-oro" data-accion="final">🏆 Mostrar Salón de la Fama</button>`}`;
    } else if (j.estado === 'empate' || j.estado === 'empate_final') {
      const empatados = (j.resultados || []).filter(r => (j.candidatos || []).includes(r.jugador_id));
      html += titCat + `<div class="centro"><div class="icono-grande">🤝</div><h2>${j.estado === 'empate' ? '¡Empate!' : '¡Empate otra vez!'}</h2></div>
        ${graficoHTML(j.resultados, null)}
        ${j.estado === 'empate' ? '<button class="btn-primario" data-accion="desempate">⚡ Desempate relámpago (30 s)</button>' : ''}
        <p class="nota">${j.estado === 'empate' ? 'O elija usted al ganador:' : 'Elija al ganador:'}</p>
        <div class="fila">${empatados.map(r => `<button class="btn-secundario" data-accion="elegir" data-id="${esc(r.jugador_id)}" data-nombre="${esc(r.nombre)}">${esc(r.nombre)}</button>`).join('')}</div>`;
    } else if (j.estado === 'final') {
      html += `<div class="centro" style="margin-top:10px"><div class="trofeo">🏆</div><h2>Salón de la Fama</h2></div>
        ${salonHTML(st.categorias, st.ganadores, true)}
        <a class="btn-oro" href="diplomas.html?j=${encodeURIComponent(CODIGO)}&todos=1" target="_blank" rel="noopener">Descargar todos los diplomas</a>`;
    }
    el.innerHTML = html;
    tick();
  }

  function renderCategorias() {
    const j = st.juego;
    const libre = !['votando', 'cerrada'].includes(j.estado) && j.estado !== 'final';
    document.getElementById('categorias').innerHTML = st.categorias.map(c => {
      const g = st.ganadores.find(x => x.categoria_orden === c.orden);
      const actual = j.categoria_actual === c.orden && j.estado !== 'lobby';
      return `<li class="${actual ? 'actual' : ''}">
        <span style="font-size:22px">${esc(c.emoji)}</span>
        <span class="nom">${c.orden}. ${esc(c.nombre)}<small>${g ? '🏅 ' + esc(g.nombre) : (actual ? 'En curso' : 'Pendiente')}</small></span>
        ${libre ? `<button class="btn-mini" data-accion="iniciar" data-orden="${c.orden}">${g ? 'Repetir' : 'Iniciar'}</button>` : ''}
      </li>`;
    }).join('');
  }

  function renderParticipantes() {
    document.getElementById('tit-part').textContent = `Participantes (${st.jugadores.length})`;
    document.getElementById('participantes').innerHTML = st.jugadores.length
      ? st.jugadores.map(p => `<li>
          <span class="nom">${esc(p.nombre)}</span>
          <button class="btn-mini" data-accion="renombrar" data-id="${esc(p.id)}" data-nombre="${esc(p.nombre)}">Corregir</button>
          <button class="btn-mini peligro" data-accion="quitar" data-id="${esc(p.id)}" data-nombre="${esc(p.nombre)}">Quitar</button>
        </li>`).join('')
      : '<li class="nota">Todavía no hay participantes. Comparta el QR.</li>';
  }

  function tick() {
    const j = st.juego;
    if (!j || j.estado !== 'votando') return;
    const s = segundosRestantes(j);
    const reloj = document.getElementById('reloj');
    if (reloj) { reloj.textContent = s + ' s'; reloj.classList.toggle('urgente', s <= 10); }
    const barra = document.getElementById('barra-tiempo');
    if (barra) barra.style.width = Math.max(0, Math.min(100, 100 * s / j.ronda_segundos)) + '%';
    if (s <= 0 && rondaCerrando !== j.ronda) {
      rondaCerrando = j.ronda;
      rpc('premios_cerrar_si_vencio', { p_codigo: CODIGO }).catch(() => {}).finally(() => setTimeout(() => refrescar(), 400));
    }
  }

  iniciar();
})();
