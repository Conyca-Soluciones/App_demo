import type { Metadata } from "next"
import "./globals.css"

// Que no salga en buscadores (también robots.ts y X-Robots-Tag en next.config.ts).
export const metadata: Metadata = {
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    // Extensiones del navegador (p. ej. Scribe, para grabar guías) agregan
    // atributos a <html> antes de que cargue React: sin esto sale el aviso de
    // hidratación. Solo aplica a los atributos de esta etiqueta.
    <html lang="es" suppressHydrationWarning>
      <body>{children}</body>
    </html>
  )
}