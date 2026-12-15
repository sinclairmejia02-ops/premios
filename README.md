# Premios Gerenciales · Claro Honduras 2026

Aplicación web de votación en vivo para el almuerzo del equipo gerencial. Cada gerente entra con el QR desde su celular, escribe su nombre y vota en 8 categorías. Al revelar cada categoría se muestra al ganador, el gráfico de votos y su diploma.

## Páginas

| Página | Para quién | Enlace |
|---|---|---|
| `index.html` | Gerentes (celular) | `https://SU-USUARIO.github.io/premios-gerenciales-claro/` |
| `admin.html?clave=…` | Presentadora (enlace secreto, sin PIN) | Se envía solo a ella |
| `index.html?pantalla=1` | Televisor o proyector (opcional) | `.../index.html?pantalla=1` |
| `diplomas.html` | Diplomas (ganadores o en blanco) | Se abre desde el panel |

## Puesta en marcha

1. **Base de datos (una sola vez):** en Supabase, abra el proyecto *claseAi* → *SQL Editor* → *New query*. Pegue el contenido del archivo `premios-supabase.sql` que recibió por separado (ya trae la clave del enlace secreto) y pulse *Run*. Si ya lo había ejecutado antes, puede ejecutarlo de nuevo sin problema. Solo crea tablas con prefijo `premios_`; no toca las tablas existentes.
2. **Publicación:** suba el contenido de esta carpeta a un repositorio de GitHub y active *Settings → Pages → Deploy from a branch → main / (root)*.
3. **Logo (opcional):** coloque el logo oficial de Claro en `img/logo-claro.png` (fondo transparente). Si no lo coloca, se muestra la palabra "claro" en rojo.
4. **Prueba:** abra el enlace secreto del panel, únase desde 2 o 3 celulares y haga una votación de práctica. Al terminar, pulse **Reiniciar todo**.

## Reglas de la dinámica

- Solo votan y pueden ganar los gerentes que se unen ese día.
- Un voto por persona y por categoría; no se puede votar por uno mismo.
- 45 segundos por categoría; se cierra antes si ya votaron todos.
- Votos secretos: al revelar solo se muestra el total por persona.
- Empate: desempate relámpago de 30 segundos entre los empatados; si se repite, decide la presentadora.
- El panel de la presentadora solo se abre con su enlace secreto; sin él, `admin.html` no permite controlar nada.
- Un ganador y un diploma por categoría.

## Configuración

Los textos del diploma (fecha, lugar, firma) y la conexión están en `js/config.js`. La clave de Supabase de ese archivo es la pública (*publishable*) y puede publicarse. **Nunca** coloque la clave *service_role* en este repositorio.

La carpeta `sql/` contiene el script sin la clave (`__CLAVE_PANEL__`), como respaldo. No suba a GitHub la versión que tiene la clave real, y comparta el enlace secreto del panel solo con la presentadora.
