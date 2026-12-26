/**
 * The form column of an auth screen. The frame around it (the dark panel,
 * the logo, the page landmark) comes from `AuthShell` in each route's layout;
 * this only sizes the card and lifts it off the page.
 */
export function AuthSplit({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex w-full max-w-md flex-col items-center *:data-[slot=card]:w-full *:data-[slot=card]:shadow-[0_1px_2px_rgb(16_18_60/0.05),0_28px_60px_-28px_rgb(16_18_60/0.35)]">
      {children}
    </div>
  )
}
