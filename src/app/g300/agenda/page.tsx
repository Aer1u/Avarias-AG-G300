import { Plus_Jakarta_Sans, JetBrains_Mono } from "next/font/google"
import { AgendaShell } from "@/components/g300/agenda"

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-agenda-sans",
  display: "swap",
})

const jetBrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-agenda-mono",
  display: "swap",
})

export default function G300AgendaPage() {
  return (
    <div className={`${plusJakarta.variable} ${jetBrainsMono.variable} ${plusJakarta.className} antialiased`}>
      <AgendaShell />
    </div>
  )
}
