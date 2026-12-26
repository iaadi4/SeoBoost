import { AppHero } from '@/components/page-shell'
import { SiteHeader } from '@/components/site-chrome'

export default function DashboardLoading() {
  return (
    <div className="min-h-screen bg-background pb-24" aria-busy="true">
      <SiteHeader signedIn variant="app" overlay />
      <main id="main-content">
        <AppHero title="Dashboard" intro="Fetching your scans and plan limits.">
          <div className="h-16 max-w-2xl animate-pulse rounded-2xl border border-white/10 bg-white/[0.06]" />
        </AppHero>
        <div className="relative z-10 container mx-auto -mt-20 max-w-6xl px-4 sm:-mt-24 sm:px-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 sm:gap-5">
            {[0, 1, 2].map((item) => (
              <div key={item} className="bento h-[8.75rem] p-6">
                <div className="h-4 w-24 animate-pulse rounded bg-muted" />
                <div className="mt-4 h-9 w-16 animate-pulse rounded-lg bg-muted" />
              </div>
            ))}
          </div>
          <div className="bento mt-14 h-56 animate-pulse" />
        </div>
      </main>
    </div>
  )
}
