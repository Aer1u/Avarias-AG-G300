import { Plus_Jakarta_Sans } from "next/font/google"
import { AgendaShell } from "@/components/g300/agenda"

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700"],
  display: "swap",
})

export default function G300AgendaPage() {
  return (
    <div className={`${plusJakarta.className} antialiased`}>
      <AgendaShell />
    </div>
  )
}
