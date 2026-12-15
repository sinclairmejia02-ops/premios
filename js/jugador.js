// Página de los gerentes (celular) y vista de pantalla grande (?pantalla=1)
(function () {
  const PANTALLA = QS.has('pantalla');
  const KEY_TOKEN = 'premios_token_' + CODIGO;
  const app = document.getElementById('app');
  const st = { juego: null, jugadores: [], categorias: [], ganadores: [], yo: null };
  let firmaPrevia = '';
  let vista = '';
  let votoEnCurso = false;
  let mensajeVoto = '';
  let rondaCerrando = -1;

  if (PANTALLA) document.body.classList.add('modo-pantalla');

  function leerToken() { try { return localStorage.getItem(KEY_TOKEN); } catch (e) { return null; } }
  function guardarToken(t) { try { localStorage.setItem(KEY_TOKEN, t); } catch (e) {} }
  function borrarToken() { try { localStorage.removeItem(KEY_TOKEN); } catch (e) {} }

  async function iniciar() {
    await sincronizarHora();
    try { st.juego = await cargarJuego(); }
    catch (e) { return mostrarError('No se pudo conectar con el servidor. Revise su conexión e intente de nuevo.'); }
    if (!st.juego) return mostrarError('Este código no corresponde a ningún juego. Verifique el QR.');
    st.categorias = await cargarCategorias(st.juego.id).catch(() => []);
    if (!PANTALLA) {
      const token = leerToken();
      if (token) {
        const yo = await rpc('premios_yo', { p_token: token }).catch(() => null);
        if (yo && yo.activo && yo.juego_id === st.juego.id) st.yo = Object.assign({}, yo, { token });
        else borrarToken();
      }
    }
    await refrescar(true);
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
      st.jugadores = jugadores;
      st.ganadores = ganadores;
      if (st.yo) {
        const yo = await rpc('premios_yo', { p_token: st.yo.token }).catch(() => undefined);
        if (yo === null) { st.yo.activo = false; }
        else if (yo) { st.yo = Object.assign({}, yo, { token: st.yo.token }); }
      }
      render(forzar);
    } catch (e) {
      console.warn(e);
    } finally {
      refrescando = false;
      if (pendiente) { const f = pendienteForzar; pendiente = false; pendienteForzar = false; refrescar(f); }
    }
  }

  function render(forzar) {
    const j = st.juego;
    const firma = [j.estado, j.ronda, j.votos_ronda, j.categoria_actual, j.ganador_id,
      st.jugadores.map(p => p.id + p.nombre).join(','), st.ganadores.map(g => g.categoria_orden + g.nombre).join(','),
      st.yo ? [st.yo.id, st.yo.nombre, st.yo.activo, st.yo.ya_voto].join(':') : '-', mensajeVoto].join('|');
    if (!forzar && firma === firmaPrevia) return;
    firmaPrevia = firma;
    try { dibujar(); } catch (e) { firmaPrevia = ''; throw e; }
  }

  function dibujar() {
    const j = st.juego;

    if (j.estado === 'final') return renderFinal();
    if (!PANTALLA && st.yo && !st.yo.activo) {
      borrarToken(); st.yo = null;
      return renderIngreso('Su nombre fue retirado de la sala. Puede volver a ingresar.', true);
    }
    if (!PANTALLA && !st.yo) return renderIngreso();
    switch (j.estado) {
      case 'lobby': return renderLobby();
      case 'votando': return renderVotacion();
      case 'cerrada': return renderCerrada();
      case 'revelado': return renderRevelado();
      case 'empate': case 'empate_final': return renderEmpate();
      default: return renderLobby();
    }
  }

  // ---------- Ingreso con nombre
  function renderIngreso(aviso, forzarVista) {
    if (vista === 'ingreso' && !forzarVista && !aviso) return; // no borrar lo que la persona está escribiendo
    vista = 'ingreso';
    app.innerHTML = `
      <section class="tarjeta centro">
        <div class="trofeo">🏆</div>
        <h1>${esc(CFG.TITULO)}</h1>
        <p class="sub">${esc(CFG.SUBTITULO)}</p>
        ${aviso ? `<div class="aviso">${esc(aviso)}</div>` : ''}
        <form id="f-ingreso" autocomplete="off" novalidate>
          <label for="nombre">Escriba su nombre</label>
          <input id="nombre" type="text" maxlength="40" placeholder="Nombre y apellido" autocapitalize="words">
          <p class="error" id="err" role="alert"></p>
          <button class="btn-primario" type="submit" id="btn-entrar">Entrar</button>
        </form>
        <p class="nota">Use su nombre y apellido para que sus compañeros lo reconozcan al votar.</p>
      </section>`;
    const f = document.getElementById('f-ingreso');
    const inp = document.getElementById('nombre');
    const err = document.getElementById('err');
    inp.addEventListener('input', () => { err.textContent = ''; });
    f.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const nombre = inp.value.trim().replace(/\s+/g, ' ');
      if (nombre.length < 2) { err.textContent = 'Escriba su nombre (al menos 2 letras).'; inp.focus(); return; }
      const btn = document.getElementById('btn-entrar');
      btn.disabled = true; btn.textContent = 'Entrando…';
      try {
        const r = await rpc('premios_unirse', { p_codigo: CODIGO, p_nombre: nombre });
        guardarToken(r.token);
        st.yo = { id: r.jugador_id, nombre: r.nombre, activo: true, ya_voto: false, juego_id: st.juego.id, token: r.token };
        vista = '';
        await refrescar(true);
      } catch (e) {
        err.textContent = mensajeError(e);
        btn.disabled = false; btn.textContent = 'Entrar';
      }
    });
  }

  // ---------- Sala de espera
  function chipsHTML() {
    return `<div class="chips">${st.jugadores.map(p =>
      `<span class="chip ${st.yo && p.id === st.yo.id ? 'yo' : ''}">${esc(p.nombre)}</span>`).join('')}</div>`;
  }
  function renderLobby() {
    vista = 'lobby';
    const n = st.jugadores.length;
    if (PANTALLA) {
      app.innerHTML = `
        <section class="tarjeta">
          <div class="pantalla-lobby">
            <div class="centro"><div class="qr-caja" id="qr"></div><div class="url-corta">${esc(urlJugador())}</div></div>
            <div>
              <h1>🏆 ${esc(CFG.TITULO)}</h1>
              <p class="sub" style="font-size:22px">${esc(CFG.SUBTITULO)}</p>
              <p style="font-size:22px">Escanee el código QR y escriba su nombre para participar.</p>
              <p class="contador" style="font-size:20px"><strong>${n}</strong> ${n === 1 ? 'gerente conectado' : 'gerentes conectados'}</p>
            </div>
          </div>
          ${chipsHTML()}
        </section>`;
      dibujarQR(document.getElementById('qr'), urlJugador(), 260);
      return;
    }
    app.innerHTML = `
      <section class="tarjeta centro">
        <div class="icono-grande">🎄</div>
        <h2>¡Bienvenido(a), ${esc(st.yo.nombre)}!</h2>
        <p class="sub">Ya está dentro. En cuanto ${esc(CFG.PRESENTADORA)} inicie, aquí aparecerá la primera categoría<span class="puntos"></span></p>
        <p class="contador"><strong>${n}</strong> ${n === 1 ? 'gerente conectado' : 'gerentes conectados'}</p>
        ${chipsHTML()}
        <p class="nota">Mantenga esta página abierta.</p>
      </section>`;
  }

  // ---------- Votación
  function candidatos() {
    const j = st.juego;
    let lista = st.jugadores.slice();
    if (j.es_desempate && j.candidatos) lista = lista.filter(p => j.candidatos.includes(p.id));
    if (st.yo) lista = lista.filter(p => p.id !== st.yo.id);
    return lista;
  }
  function cabeceraCategoria() {
    const j = st.juego;
    const c = categoriaDe(st.categorias, j.categoria_actual);
    return `
      <div class="cab-votacion">
        <span>Categoría ${c.orden} de ${st.categorias.length || 8} ${j.es_desempate ? '<span class="badge-desempate">Desempate</span>' : ''}</span>
        ${j.estado === 'votando' ? `<span class="reloj" id="reloj">${segundosRestantes(j)} s</span>` : ''}
      </div>
      ${j.estado === 'votando' ? `<div class="barra-tiempo"><span id="barra-tiempo" style="width:100%"></span></div>` : '<div style="height:12px"></div>'}
      <div class="centro">
        <div class="cat-emoji">${esc(c.emoji)}</div>
        <div class="cat-nombre">${esc(c.nombre)}</div>
        <p class="cat-desc">${esc(c.descripcion)}</p>
      </div>`;
  }
  function renderVotacion() {
    vista = 'votacion';
    const j = st.juego;
    const total = st.jugadores.length;
    let cuerpo = '';
    if (PANTALLA) {
      cuerpo = `<p class="centro" style="font-size:24px;margin:18px 0 4px">📱 Voten desde su celular</p>${progresoHTML(j.votos_ronda, total)}`;
    } else if (st.yo.ya_voto) {
      cuerpo = `<div class="centro"><div class="ok-voto">✅</div><h2>Su voto quedó registrado</h2>
        <p class="sub">Esperando a los demás<span class="puntos"></span></p></div>${progresoHTML(j.votos_ronda, total)}`;
    } else {
      const lista = candidatos();
      if (!lista.length) {
        cuerpo = `<div class="aviso centro">En esta ronda no tiene por quién votar. Espere el resultado.</div>${progresoHTML(j.votos_ronda, total)}`;
      } else {
        cuerpo = `
          <p class="centro" style="font-weight:700;margin:14px 0 0">Toque un nombre para votar (un solo voto)</p>
          ${j.es_desempate ? '<p class="centro nota" style="margin-top:4px">Desempate: solo están los empatados.</p>' : ''}
          <div class="opciones" id="opciones">
            ${lista.map(p => `<button class="opcion" data-id="${esc(p.id)}"><span>${esc(p.nombre)}</span><span class="flecha">›</span></button>`).join('')}
          </div>
          ${mensajeVoto ? `<p class="error centro">${esc(mensajeVoto)}</p>` : ''}
          <p class="nota centro">Su nombre no aparece: no puede votar por usted mismo.</p>
          ${progresoHTML(j.votos_ronda, total)}`;
      }
    }
    app.innerHTML = `<section class="tarjeta">${cabeceraCategoria()}${cuerpo}</section>`;
    const op = document.getElementById('opciones');
    if (op) op.addEventListener('click', (ev) => {
      const b = ev.target.closest('.opcion');
      if (b) votar(b.dataset.id, b);
    });
    tick();
  }
  async function votar(id, boton) {
    if (votoEnCurso) return;
    if (segundosRestantes(st.juego) <= 0) { mensajeVoto = MENSAJES.TIEMPO_AGOTADO; render(true); return; }
    votoEnCurso = true;
    document.querySelectorAll('.opcion').forEach(b => { b.disabled = true; });
    boton.classList.add('elegida');
    try {
      await rpc('premios_votar', { p_token: st.yo.token, p_votado: id });
      st.yo.ya_voto = true; mensajeVoto = '';
    } catch (e) {
      const k = codigoError(e);
      if (k === 'YA_VOTASTE') { st.yo.ya_voto = true; mensajeVoto = ''; }
      else mensajeVoto = mensajeError(e);
    } finally {
      votoEnCurso = false;
      await refrescar(true);
    }
  }

  // ---------- Votación cerrada
  function renderCerrada() {
    vista = 'cerrada'; mensajeVoto = '';
    app.innerHTML = `
      <section class="tarjeta">${cabeceraCategoria()}
        <div class="centro">
          <div class="tambor">🥁</div>
          <h2>¡Votación cerrada!</h2>
          <p class="sub">${esc(CFG.PRESENTADORA.charAt(0).toUpperCase() + CFG.PRESENTADORA.slice(1))} revelará al ganador en un momento<span class="puntos"></span></p>
          <p class="contador">${st.juego.votos_ronda} votos recibidos</p>
        </div>
      </section>`;
  }

  // ---------- Ganador
  function renderRevelado() {
    vista = 'revelado'; mensajeVoto = '';
    const j = st.juego;
    const c = categoriaDe(st.categorias, j.categoria_actual);
    const g = st.ganadores.find(x => x.categoria_orden === j.categoria_actual);
    const nombre = g ? g.nombre : ((j.resultados || []).find(r => r.jugador_id === j.ganador_id) || {}).nombre || '';
    const soyYo = st.yo && j.ganador_id === st.yo.id;
    app.innerHTML = `
      <section class="tarjeta centro">
        <div class="cat-emoji">${esc(c.emoji)}</div>
        <div class="cat-nombre">${esc(c.nombre)}</div>
        <p class="premio-para">Y el premio es para…</p>
        <div class="ganador-nombre">${esc(nombre)}</div>
        ${soyYo ? '<div class="felicidades">🎉 ¡Felicidades! Usted es el ganador de esta categoría.</div>' : ''}
        ${g && g.decidido_por === 'presentadora' ? `<p class="nota">Desempate decidido por ${esc(CFG.PRESENTADORA)}.</p>` : ''}
        ${graficoHTML(j.resultados, j.ganador_id)}
        ${!PANTALLA ? `<a class="${soyYo ? 'btn-oro' : 'btn-secundario'}" href="${diplomaURL(c.orden)}" target="_blank" rel="noopener">${soyYo ? '🏅 Descargar mi diploma' : 'Ver diploma'}</a>` : ''}
        <p class="nota">Espere la siguiente categoría<span class="puntos"></span></p>
      </section>`;
    celebrar('r' + j.ronda);
  }

  // ---------- Empate
  function renderEmpate() {
    vista = 'empate'; mensajeVoto = '';
    const j = st.juego;
    const nombres = (j.resultados || []).filter(r => (j.candidatos || []).includes(r.jugador_id)).map(r => r.nombre);
    app.innerHTML = `
      <section class="tarjeta">${cabeceraCategoria()}
        <div class="centro">
          <div class="icono-grande">🤝</div>
          <h2>¡Empate!</h2>
          <p style="font-weight:700">${nombres.map(esc).join(' · ')}</p>
          ${graficoHTML(j.resultados, null)}
          <div class="aviso">${j.estado === 'empate'
            ? 'Se viene un desempate relámpago de 30 segundos entre los empatados.'
            : `Volvieron a empatar. ${esc(CFG.PRESENTADORA.charAt(0).toUpperCase() + CFG.PRESENTADORA.slice(1))} elegirá al ganador.`}</div>
        </div>
      </section>`;
  }

  // ---------- Final
  function renderFinal() {
    vista = 'final';
    app.innerHTML = `
      <section class="tarjeta centro">
        <div class="trofeo">🏆</div>
        <h1>Salón de la Fama</h1>
        <p class="sub">${esc(CFG.TITULO)} · ${esc(CFG.SUBTITULO)}</p>
        ${salonHTML(st.categorias, st.ganadores, !PANTALLA)}
        <p class="nota" style="font-size:${PANTALLA ? '20px' : '14px'}">¡Gracias por participar y felices fiestas! 🎄</p>
      </section>`;
    celebrar('final');
  }

  // ---------- Temporizador
  function tick() {
    const j = st.juego;
    if (!j || j.estado !== 'votando') return;
    const s = segundosRestantes(j);
    const reloj = document.getElementById('reloj');
    if (reloj) { reloj.textContent = s + ' s'; reloj.classList.toggle('urgente', s <= 10); }
    const barra = document.getElementById('barra-tiempo');
    if (barra) barra.style.width = Math.max(0, Math.min(100, 100 * s / j.ronda_segundos)) + '%';
    if (s <= 0) {
      document.querySelectorAll('.opcion').forEach(b => { b.disabled = true; });
      if (rondaCerrando !== j.ronda) {
        rondaCerrando = j.ronda;
        rpc('premios_cerrar_si_vencio', { p_codigo: CODIGO }).catch(() => {}).finally(() => setTimeout(() => refrescar(), 400));
      }
    }
  }

  iniciar();
})();
