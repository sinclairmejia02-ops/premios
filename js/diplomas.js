// Diplomas: ?c=N (un ganador) · ?todos=1 (todos los ganadores) · ?blanco=1 (en blanco para imprimir)
(function () {
  const app = document.getElementById('app');
  const herr = document.getElementById('herramientas');
  const modoBlanco = QS.has('blanco');
  const modoTodos = QS.has('todos');
  const orden = parseInt(QS.get('c'), 10);

  function diplomaHTML(cat, nombre) {
    return `
      <div class="diploma">
        <div class="franja"></div><div class="franja abajo"></div>
        <div class="borde-ext"></div><div class="borde-int"></div>
        <div class="esquina e1"></div><div class="esquina e2"></div><div class="esquina e3"></div><div class="esquina e4"></div>
        <div class="contenido">
          <div class="cabecera">
            ${logoHTML()}
            <div class="evento">${esc(CFG.TITULO)}<small>${esc(CFG.SUBTITULO)}</small></div>
          </div>
          <div class="cuerpo">
          <div class="tipo">Diploma de Reconocimiento</div>
          <div class="sello">★ Votado por el equipo gerencial ★</div>
          <div class="otorga">Se otorga a</div>
          ${nombre ? `<div class="nombre">${esc(nombre)}</div>` : '<div class="linea-nombre"></div>'}
          <div class="como">como ganador(a) de la categoría</div>
          <div class="categoria">${esc(cat.emoji)} ${esc(cat.nombre)}</div>
          <div class="desc">${esc(cat.descripcion)}</div>
          </div>
          <div class="pie-diploma">
            <div class="fecha">${esc(CFG.LUGAR)}, ${esc(CFG.FECHA_EVENTO)}</div>
            <div class="medalla">🏅</div>
            <div class="firma">${esc(CFG.FIRMA_NOMBRE)}<small>${esc(CFG.FIRMA_CARGO)}</small></div>
          </div>
        </div>
      </div>`;
  }

  function nombreArchivo(cat, nombre) {
    const limpio = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9 _.-]/g, '').trim();
    return `Diploma - ${limpio(cat.nombre)}${nombre ? ' - ' + limpio(nombre) : ''}.png`;
  }

  function ajustarEscala() {
    document.querySelectorAll('.diploma-marco').forEach(m => {
      const d = m.querySelector('.diploma');
      const esc = Math.min(1, m.clientWidth / 1123);
      d.style.transform = `scale(${esc})`;
      m.style.height = Math.round(794 * esc) + 'px';
    });
  }

  async function descargarImagen(item, cat, nombre, boton) {
    if (!window.html2canvas) return alert('No se pudo cargar el generador de imágenes. Use "Imprimir / Guardar PDF".');
    boton.disabled = true; const t = boton.textContent; boton.textContent = 'Generando…';
    try {
      await document.fonts.ready;
      const canvas = await html2canvas(item.querySelector('.diploma'), {
        scale: 2, backgroundColor: '#fffdf8', useCORS: true,
        onclone: (doc) => { doc.querySelectorAll('.diploma').forEach(d => { d.style.transform = 'none'; }); }
      });
      const a = document.createElement('a');
      a.download = nombreArchivo(cat, nombre);
      a.href = canvas.toDataURL('image/png');
      document.body.appendChild(a); a.click(); a.remove();
    } catch (e) {
      alert('No se pudo generar la imagen. Use "Imprimir / Guardar PDF".');
    } finally { boton.disabled = false; boton.textContent = t; }
  }

  async function iniciar() {
    let juego;
    try { juego = await cargarJuego(); } catch (e) { return mostrarError('No se pudo conectar con el servidor.'); }
    if (!juego) return mostrarError('El juego no existe.');
    const [categorias, ganadores] = await Promise.all([cargarCategorias(juego.id), cargarGanadores(juego.id)]);

    let lista = [];
    if (modoBlanco) lista = categorias.map(c => ({ cat: c, nombre: null }));
    else if (modoTodos) lista = categorias.map(c => ({ cat: c, g: ganadores.find(g => g.categoria_orden === c.orden) }))
      .filter(x => x.g).map(x => ({ cat: x.cat, nombre: x.g.nombre }));
    else if (orden) {
      const c = categorias.find(x => x.orden === orden);
      const g = ganadores.find(x => x.categoria_orden === orden);
      if (c && g) lista = [{ cat: c, nombre: g.nombre }];
    }

    herr.innerHTML = `
      <button class="btn-primario" id="btn-imprimir">🖨️ Imprimir / Guardar PDF</button>
      <p>${modoBlanco ? 'Diplomas sin nombre, para escribirlo a mano al entregarlos.' : 'En el celular, "Guardar imagen" descarga el diploma; para PDF use "Imprimir" y elija "Guardar como PDF".'}</p>`;
    document.getElementById('btn-imprimir').addEventListener('click', () => window.print());

    if (!lista.length) {
      app.innerHTML = `<section class="tarjeta centro" style="max-width:520px"><div class="icono-grande">🏅</div>
        <p>${orden ? 'Esta categoría todavía no tiene ganador.' : 'Todavía no hay ganadores.'}</p></section>`;
      return;
    }

    app.innerHTML = lista.map((x, i) => `
      <div class="diploma-item" data-i="${i}">
        <div class="diploma-marco">${diplomaHTML(x.cat, x.nombre)}</div>
        <button class="btn-mini no-imprimir" data-descargar="${i}">⬇️ Guardar imagen</button>
      </div>`).join('');
    ponerLogos();
    ajustarEscala();
    window.addEventListener('resize', ajustarEscala);
    app.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-descargar]');
      if (!b) return;
      const i = parseInt(b.dataset.descargar, 10);
      descargarImagen(b.closest('.diploma-item'), lista[i].cat, lista[i].nombre, b);
    });
  }

  iniciar();
})();
