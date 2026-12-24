# Lector bilingüe para Zotero

Leé en español los PDF que están en inglés, página por página, sin salir de Zotero. El PDF queda a la
izquierda, con su zoom, selección y anotaciones; a la derecha aparece la traducción de la página visible.
La hace un modelo local: **los documentos no salen de tu máquina**.

*A Zotero 10 plugin that shows a local, page-by-page Spanish translation next to the English PDF.*

- Se lee de corrido: al bajar por la traducción, el PDF la acompaña, y al revés.
- Prepara la página siguiente mientras leés la actual.
- Guarda lo traducido: volver a una página es inmediato, incluso con el modelo apagado.
- Une los párrafos cortados entre páginas y omite los encabezados repetidos.
- Señala las cifras del original que no aparecen en la traducción y los párrafos con notación matemática.

## Requisitos

- Zotero 10 (probado con 10.0.7 en Ubuntu, versión Flatpak)
- Linux con systemd, [uv](https://docs.astral.sh/uv/) y [Ollama](https://ollama.com/download)
- Unos 3,3 GB para el modelo. Con 4 GB de memoria de video entra completo en la GPU.

## Instalar

```bash
ollama pull translategemma:4b
git clone https://github.com/Danor07/lector-bilingue
cd lector-bilingue
./instalar.sh
```

Después bajá `lector-bilingue.xpi` de [Releases](https://github.com/Danor07/lector-bilingue/releases) y, en Zotero,
abrí **Herramientas → Complementos → engranaje → Instalar complemento desde archivo…**.
Al abrir un PDF aparece el botón **ES** en la barra del lector.

En macOS o Windows el servicio no tiene instalador y no está probado. Debería alcanzar con instalar las
dependencias de `servicio/pyproject.toml` y ejecutar `python servidor.py` dentro de `servicio/`.

## Límites

- Solo de inglés a español, y solo PDF con texto seleccionable. Los escaneos necesitan OCR.
- Fórmulas separadas, tablas y figuras dicen «ver original». La notación dentro de un párrafo pasa por el
  modelo y puede salir mal; esos párrafos llevan un aviso.
- Un modelo de este tamaño falla en matices y terminología. Ante una frase clave, mirá el original.
- Usa partes internas del lector de Zotero, así que una versión nueva puede romperlo.

## Velocidad

RTX 3050 de 4 GB, TranslateGemma 4B Q4, artículo de unos 4.500 caracteres por página:

| Medida | Resultado |
| --- | --- |
| Primer párrafo completo | 6 s (10 s con el modelo en frío) |
| Página completa | 13 a 18 s (29 s en frío, página más densa) |
| Página siguiente tras 20 s de lectura | inmediata |
| Página ya traducida | inmediata |

## Cómo funciona

| Parte | Qué hace |
| --- | --- |
| `extension/` | Detecta la página, toma los párrafos del texto estructurado de Zotero 10 y muestra el panel |
| `servicio/` | FastAPI en `127.0.0.1:8791`: cola con prioridad para la página visible y caché SQLite |
| Ollama | Ejecuta el modelo |

El servicio solo escucha en la máquina local, rechaza pedidos de páginas web y no registra contenido.
Las traducciones quedan en `~/.local/share/lector-bilingue/datos/`. No modifica el PDF ni la base de Zotero.

    systemctl --user status lector-bilingue
    ./desinstalar.sh                            # quita los servicios, conserva los datos

### Opcional: Claude Haiku

Está apagado. `./configurar-haiku.sh` lo activa con una clave propia de la API de Anthropic y agrega un
selector al panel. Con ese motor, **el texto de cada párrafo se envía a Anthropic** y se cobra por uso.
Para volver a solo local, borrá `~/.config/lector-bilingue/entorno` y reiniciá `lector-bilingue`.
La integración se probó con respuestas simuladas, todavía no contra la API real.

## Desarrollo

Hace falta Node 22.13 o posterior; la extensión no tiene dependencias.

    node extension/construir.mjs                      # arma lector-bilingue.xpi
    uv run --project servicio python pruebas/prueba_servicio.py

## Licencia

[MIT](LICENSE). El modelo TranslateGemma tiene sus propios términos de uso.
