import { Plus_Jakarta_Sans } from "next/font/google"

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["300", "400", "500", "600"],
  display: "swap",
})

export default function WorkspacesLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <div
      className={`${plusJakarta.className} font-light antialiased [&_button]:font-[inherit] [&_input]:font-[inherit] [&_select]:font-[inherit] [&_textarea]:font-[inherit]`}
    >
      {children}
    </div>
  )
}
