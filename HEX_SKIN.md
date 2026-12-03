# Skin de terreno hex estilo Battle for Wesnoth

La capa "Hex Wesnoth" hornea los tiles reales de Battle for Wesnoth en una
textura global y la usa como albedo del terreno 3D existente. No convierte el
juego a un tablero plano: la altura, el streaming de chunks, la vegetación y la
jugabilidad siguen intactas.

## Cómo funciona

1. `src/world/HexGrid.js`
   Retícula hexagonal. Centro de un hex en coordenadas del mundo:

   ```
   x = 0.75 * size * col
   z = size * row - 0.5 * size * col
   ```

   Con `size = 24` y mundo de 1200 u salen **3553 hexes** (~67 x 50).
2. `src/world/HexTerrainMap.js`
   Clasifica cada hex de forma determinista usando `ecosystemAt`, `flowAt`,
   `distanceToPath`, `WATER_LEVEL`, el lago y el castillo. Devuelve una de las
   familias de `src/world/wesnothTiles.js` + una variante con hash.
3. `src/world/HexBakePlan.js`
   Genera la lista pura de operaciones: un `base` por hex y un `transition`
   (familia del vecino + dirección) por cada borde que cambia de familia. Las
   transiciones se ordenan por prioridad de familia.
4. `src/world/HexTextureBaker.js`
   Compone la textura en canvas/OffscreenCanvas. La fila 0 del canvas es el
   norte del mundo, igual que las UVs de mundo que ya usaba `Terrain.js`.
5. `src/world/HexTerrainSkin.js` + `World.js`
   Carga los tiles curados, hornea y aplica la textura al material del terreno.
   Si los assets faltan, el terreno vuelve automáticamente a su material
   original.

## Modos

- **Una cara (por defecto):** solo la familia con mayor prioridad "sangra"
  sobre el borde. Transiciones más limpias y baratas.
- **Dos caras:** ambas familias sangran, como Wesnoth puro.
- **Estilos:** `long`, `medium`, `abrupt` (solo las familias de hierba los
  tienen; el resto hace fallback a su estilo `base`).

## Uso en el Studio

Abre el estudio de generación ("Hex Wesnoth") para:

- ver una previsualización top-down de las familias;
- cambiar el tamaño de hex (12-48 u), estilo de transición, una/dos caras y la
  resolución de textura (1024/2048/4096);
- activar/desactivar la skin o rehacer la textura sin recargar.

## Assets y licencia

Los tiles viven en `public/assets/terrain/wesnoth/`. Para refrescarlos:

```bash
npm run fetch:wesnoth
```

Son arte de Battle for Wesnoth (GPL v2+). El proyecto se distribuye por tanto
como `GPL-2.0-or-later`: ver `LICENSE` y `THIRD_PARTY_NOTICES.md`.

## Notas de rendimiento

- 2048² son ~34 px/hex; 4096² son ~68 px/hex pero cuestan ~67 MB de RGBA más
  mipmaps.
- El detalle procedural de alta frecuencia sigue aplicándose encima para
  mantener relieve de cerca.
- Móvil: `eco` mantiene 1024² para no castigar memoria, pero `low`/`mid` usan
  2048² si la GPU lo soporta; además ya no se apaga del todo el detalle
  procedural en perfil bajo, se reduce a ~35-55% para que el suelo no se lea
  como un blur plano.
- Si quieres forzar más resolución en un móvil potente, prueba `?perf=high`.
- Si se quiere nitidez absoluta a ras de suelo, el siguiente paso serían
  texturas por chunk (ya hay streaming/LOD listo para recibirlas).