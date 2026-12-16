"use client"

import { useEffect, useRef } from "react"
import { Bold } from "lucide-react"
import { Button } from "@/components/ui/button"
import { htmlDeTexto, textoDeNodo } from "@/lib/clausula-html"

// ---------------------------------------------------------------------------
// Texto de una cláusula para escribir encima, como en un documento
// (lib/clausula-html.ts). El navegador maneja el contenido: React lo pone una
// vez al abrir y después solo lee lo escrito. Para volver a ponerlo (volver al
// texto de la plantilla) hay que montarlo otra vez con otra `key`.
// ---------------------------------------------------------------------------

export function EditorClausula({
  texto,
  valores,
  onChange,
  disabled,
  etiqueta,
  marcador,
}: {
  texto: string
  valores: Record<string, string>
  onChange: (texto: string) => void
  disabled: boolean
  etiqueta: string
  marcador?: string
}) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.innerHTML = htmlDeTexto(texto, valores)
    // Enter crea un párrafo (<div>) en todos los navegadores.
    document.execCommand("defaultParagraphSeparator", false, "div")
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo al abrir
  }, [])

  const avisar = () => {
    if (ref.current) onChange(textoDeNodo(ref.current))
  }

  // Doble clic en un dato: pasa a ser texto normal (ya no sigue a la minuta).
  function soltarDato(e: React.MouseEvent) {
    const dato = (e.target as HTMLElement).closest<HTMLElement>("[data-dato]")
    if (!dato || disabled) return
    const suelto = document.createTextNode(dato.textContent ?? "")
    dato.replaceWith(suelto)
    const seleccion = window.getSelection()
    const rango = document.createRange()
    rango.selectNodeContents(suelto)
    seleccion?.removeAllRanges()
    seleccion?.addRange(rango)
    avisar()
  }

  return (
    <div className="space-y-1">
      <div
        ref={ref}
        role="textbox"
        aria-multiline="true"
        aria-label={etiqueta}
        contentEditable={!disabled}
        suppressContentEditableWarning
        data-placeholder={marcador}
        onInput={avisar}
        onDoubleClick={soltarDato}
        onPaste={(e) => {
          // De Word o de un PDF solo se trae el texto, sin sus estilos.
          e.preventDefault()
          document.execCommand("insertText", false, e.clipboardData.getData("text/plain"))
        }}
        onDrop={(e) => e.preventDefault()}
        className="min-h-24 w-full rounded-md border bg-background px-3 py-2 text-sm leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-primary [&>div+div]:mt-2"
      />
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="h-7 text-xs"
        disabled={disabled}
        // mousedown: el clic no debe quitar la selección del texto.
        onMouseDown={(e) => {
          e.preventDefault()
          document.execCommand("bold")
          avisar()
        }}
      >
        <Bold className="size-3.5" /> Negrita
      </Button>
    </div>
  )
}
