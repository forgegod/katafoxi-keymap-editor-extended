import { lightDisplayRgb, type LayoutKey, type Rgb } from '@keymap-editor/keymap-core'
import { getComputedParams, getKeyBoundingBox, layoutKeyGeometry } from '../../key-units'

export function previewBoard(layout: readonly LayoutKey[]) {
  const keys = layout.flatMap((key, index) => {
    if (key.absent) return []
    const { position, size, rotation } = layoutKeyGeometry(key)
    const box = getComputedParams(position, size, rotation)
    return [{ ...box, index, bounds: getKeyBoundingBox(position, size, rotation), radians: box.a * Math.PI / 180 }]
  })
  const min = {
    x: Math.min(...keys.map(key => key.bounds.min.x)),
    y: Math.min(...keys.map(key => key.bounds.min.y))
  }
  const width = Math.max(...keys.map(key => key.bounds.max.x)) - min.x
  const height = Math.max(...keys.map(key => key.bounds.max.y)) - min.y

  function fit(canvas: HTMLCanvasElement) {
    const scale = Math.min((canvas.width - 14) / width, (canvas.height - 14) / height)
    return {
      scale,
      x: (canvas.width - width * scale) / 2 - min.x * scale,
      y: (canvas.height - height * scale) / 2 - min.y * scale
    }
  }

  return {
    draw(context: CanvasRenderingContext2D, color: (index: number) => Rgb, selected?: number) {
      const { canvas } = context
      context.clearRect(0, 0, canvas.width, canvas.height)
      if (!keys.length) return
      const { scale, x, y } = fit(canvas)
      context.save()
      context.translate(x, y)
      context.scale(scale, scale)
      for (const key of keys) {
        const rgb = lightDisplayRgb(color(key.index))
        context.save()
        context.translate(key.x + key.rx, key.y + key.ry)
        context.rotate(key.radians)
        context.beginPath()
        context.roundRect(-key.rx, -key.ry, key.u, key.h, 6)
        context.fillStyle = `rgb(${rgb.join(' ')})`
        context.fill()
        context.strokeStyle = '#9da6b6'
        context.lineWidth = Math.min(3, 1 / scale)
        context.stroke()
        if (key.index === selected) {
          context.beginPath()
          context.arc(key.u / 2 - key.rx, key.h / 2 - key.ry, 8, 0, Math.PI * 2)
          context.strokeStyle = '#080a0e'
          context.lineWidth = 6
          context.stroke()
          context.fillStyle = '#fff'
          context.fill()
        }
        context.restore()
      }
      context.restore()
    },
    hit(canvas: HTMLCanvasElement, clientX: number, clientY: number) {
      if (!keys.length) return undefined
      const bounds = canvas.getBoundingClientRect()
      const { scale, x, y } = fit(canvas)
      const boardX = ((clientX - bounds.left) / bounds.width * canvas.width - x) / scale
      const boardY = ((clientY - bounds.top) / bounds.height * canvas.height - y) / scale
      return keys.findLast(key => {
        const dx = boardX - key.x - key.rx, dy = boardY - key.y - key.ry
        const localX = dx * Math.cos(key.radians) + dy * Math.sin(key.radians) + key.rx
        const localY = dy * Math.cos(key.radians) - dx * Math.sin(key.radians) + key.ry
        return localX >= 0 && localX <= key.u && localY >= 0 && localY <= key.h
      })?.index
    }
  }
}
