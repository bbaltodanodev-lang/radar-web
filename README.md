# Radar

Memecoins de Solana y criptomonedas en vivo, de 1 minuto a 7 días. Para quien quiere ver el riesgo y las comisiones reales antes de decidir. Gratis y de solo lectura: no compra, no vende y no pide conectar una billetera.

**[Ver el sitio en vivo](https://radar-memecoins.vercel.app)**

![JavaScript ES Modules](https://img.shields.io/badge/JavaScript-ES%20Modules-F7DF1E?style=flat&logo=javascript&logoColor=black)
![Node.js 24](https://img.shields.io/badge/Node.js-24-5FA04E?style=flat&logo=nodedotjs&logoColor=white)
![PWA](https://img.shields.io/badge/PWA-5A0FC8?style=flat&logo=pwa&logoColor=white)
![Vercel Functions](https://img.shields.io/badge/Vercel-Functions-000000?style=flat&logo=vercel&logoColor=white)
[![CI](https://github.com/bbaltodanodev-lang/radar-web/actions/workflows/ci.yml/badge.svg)](https://github.com/bbaltodanodev-lang/radar-web/actions/workflows/ci.yml)

![Lista de monedas de Radar con el veredicto y el resultado de cada una](docs/portada.webp)

> **Aviso.** Radar es informativo y educativo. No es consejo financiero. Sus cálculos salen de datos públicos del momento y no son una promesa: una memecoin puede caer a cero en minutos.

## Qué hace

- **Precio en vivo** cada pocos segundos, con la antigüedad del dato siempre a la vista.
- **Diez lapsos**, de 1 minuto a 7 días: precio, volumen, compras, ventas y billeteras.
- **Resultado neto**: cuánto habría ganado o perdido un monto, ya con la comisión del pool, la de la app, el gas y el impacto de la operación.
- **Veredicto explicado** («Sí», «Espera» o «No») según el riesgo de estafa, la presión compradora, la volatilidad y si la moneda se puede vender.
- **Vista Cripto** con Bitcoin, Ethereum, Solana y otras grandes, sin veredicto.
- **Favoritas y alertas** guardadas en el dispositivo, sin cuenta ni registro.
- **PWA instalable** que abre sin conexión con la última copia guardada.
- **Honestidad con los datos**: lo aproximado lleva «≈» y lo que falta dice por qué.

## Fuentes de datos

| Fuente | Para qué |
| --- | --- |
| Jupiter | Precio, listas, seguridad del token y cotizaciones de lectura |
| DexScreener | Pares, liquidez y enlaces de cada moneda |
| GeckoTerminal | Tendencias, velas y operaciones |
| Binance | Precio y velas de las criptomonedas grandes |
| CoinGecko | Lo más buscado y metadatos |
| Yahoo Finance | Cotización de Take-Two en el Nasdaq |

Todas son públicas y pertenecen a sus respectivos dueños. Radar no está afiliado a ninguna.

## Arquitectura

```mermaid
flowchart LR
  U["Navegador (PWA)"] -->|"precio en vivo"| J["Jupiter y Binance"]
  U -->|"/api"| C["CDN de Vercel"]
  C --> F["Función única<br/>caché y cupos por fuente"]
  F --> E["APIs públicas"]
  U <--> D[("IndexedDB y<br/>service worker")]
```

- **El navegador pide el precio directo.** Si la fuente limita o falla, pasa solo al respaldo en la nube.
- **Una sola función de datos.** Todas las rutas comparten caché, límites y prioridades: cuando el cupo escasea, el precio pasa primero.
- **Degradación ordenada.** Si una fuente cae, se sirve su última copia buena y se espera antes de reintentar.
- **Mismo núcleo en ambos lados.** Los módulos de `web/nucleo` son puros y los usan el navegador y el servidor.

## Tecnologías

| Área | Herramientas |
| --- | --- |
| Interfaz | JavaScript con módulos ES, HTML y CSS, sin framework |
| Servidor | Funciones de Vercel sobre Node.js 24 |
| Sin conexión | Service worker, IndexedDB y manifiesto web |
| Imágenes | `sharp`, la única dependencia directa |
| Pruebas | `node:test` y GitHub Actions |

## Estructura

```text
├── api/        Funciones publicadas en Vercel
├── lib/        Fuentes, caché, límites y rutas de la API
├── web/        Interfaz, service worker y núcleo de cálculo
├── config/     Cadencias de actualización
├── pruebas/    Pruebas y respuestas guardadas
└── scripts/    Compilación, revisión y servidor local
```

## Ejecutar en local

Requiere Node.js 24. No hace falta ninguna clave: por defecto usa respuestas guardadas y las funciones no salen a internet.

```bash
git clone https://github.com/bbaltodanodev-lang/radar-web.git
cd radar-web
npm ci
npm run dev
```

Abra `http://localhost:3000/?demo=1` para ver la interfaz con datos de prueba.

| Comando | Uso |
| --- | --- |
| `npm test` | Pruebas del núcleo, la API y la interfaz |
| `npm run build` | Genera `dist/` con archivos con hash |
| `npm run test:build` | Pruebas de la compilación, el servidor y el service worker |
| `npm run revisar` | Revisión de seguridad previa a publicar |

## Calidad y seguridad

- **CI en cada push y pull request**: revisión de seguridad, pruebas, compilación y pruebas de lo compilado.
- **Pruebas sin red**, con respuestas reales guardadas, para que den siempre lo mismo.
- **CSP estricta** y cabeceras de aislamiento; el servidor solo llama a una lista cerrada de fuentes de datos.
- **Límite de peticiones por IP** para proteger el cupo compartido. La IP no se guarda en claro ni se registra.
- **Accesibilidad**: enlace para saltar al contenido, etiquetas ARIA y textos para lectores de pantalla.

Las tipografías Inter y JetBrains Mono se incluyen con su licencia OFL en `web/fuentes`.

## Autor

**Bernal Baltodano**, ingeniero de sistemas y desarrollador full stack en Costa Rica.

[Portafolio](https://bbaltodano-portafolio.vercel.app) · [LinkedIn](https://www.linkedin.com/in/bernal-baltodano) · [GitHub](https://github.com/bbaltodanodev-lang)
