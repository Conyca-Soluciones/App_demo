import type { MetadataRoute } from "next"

// La app es privada (se entra con usuario y contraseña): ningún buscador debe
// indexarla. Junto con `robots: noindex` del layout y el encabezado
// X-Robots-Tag de next.config.ts.
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: "*", disallow: "/" } }
}
