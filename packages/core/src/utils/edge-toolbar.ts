// Ported from @xyflow/system (MIT, Copyright (c) 2019-2025 webkid GmbH), packages/system/src/utils/edge-toolbar.ts @ 1.0.1.
const alignXToPercent: Record<'left' | 'center' | 'right', number> = {
  left: 0,
  center: 50,
  right: 100,
}

const alignYToPercent: Record<'top' | 'center' | 'bottom', number> = {
  top: 0,
  center: 50,
  bottom: 100,
}

// skillsaw-exempt CQ-PARAM: an exported function of the port, with the parameters of upstream
export function getEdgeToolbarTransform(
  x: number,
  y: number,
  zoom: number,
  alignX: 'left' | 'center' | 'right' = 'center',
  alignY: 'top' | 'center' | 'bottom' = 'center',
): string {
  return `translate(${x}px, ${y}px) scale(${1 / zoom}) translate(${-(alignXToPercent[alignX] ?? 50)}%, ${-(
    alignYToPercent[alignY] ?? 50
  )}%)`
}
