import { Heading, Text } from '@radix-ui/themes'
import { deploymentConfigured, isDevnet } from '../deployment'
import { useFunnel } from '../marketApi'
import './Funnel.css'

const steps = [['visit', 'Visit'], ['connect', 'Connect'], ['funded', 'Funded'], ['first_trade', 'First trade'], ['day2', 'Day 2+']] as const
const format = new Intl.NumberFormat()
const pct = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 })
const dateLabel = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' })

export function FunnelView() {
  const enabled = isDevnet && deploymentConfigured
  const { data, error } = useFunnel(enabled)
  return <section className="funnel-view" aria-labelledby="funnel-title">
    <header><Heading id="funnel-title" size="7">Usage funnel</Heading>
      {enabled && <Text as="p" size="2" className="muted">Last 14 days in UTC. Visits count sessions and later steps count unique wallets. Day 2+ measures returns from wallets that first traded on an earlier day.</Text>}
    </header>
    {!enabled ? <Text>Usage analytics require a configured devnet deployment.</Text> : !data?.funnel ? <Text role="status">{error ? 'Analytics are temporarily unavailable.' : 'Loading funnel…'}</Text> : <>
      {error && <Text role="status">Could not refresh analytics. Showing the last response.</Text>}
      <div className="funnel-days" role="region" aria-label="Daily funnel">{[...data.funnel].reverse().map((day) => {
        const scale = Math.max(1, ...steps.map(([step]) => day[step]))
        return <article key={day.date}><Heading as="h2" size="2"><time dateTime={day.date}>{dateLabel.format(new Date(day.date))}</time></Heading>
          <dl>{steps.map(([step, label], i) => {
            const previous = step === 'day2' ? day.day2Eligible : i > 0 ? day[steps[i - 1][0]] : day.visit
            return <div key={step}><dt>{label}</dt><dd className="funnel-track" aria-hidden="true"><span style={{ width: `${day[step] / scale * 100}%` }} /></dd>
              <dd>{format.format(day[step])}</dd><dd className="muted" title={step === 'day2' ? 'Share of all prior first traders' : 'Relative to the previous step'}>{previous ? pct.format(day[step] / previous) : '—'}</dd></div>
          })}</dl>
        </article>
      })}</div>
      <section className="funnel-errors" aria-label="Top browser errors"><Heading as="h2" size="4">Top browser errors</Heading>
        {data.errors.length === 0 ? <Text size="2" className="muted">No browser errors reported.</Text> : <ul>{data.errors.map((row) => (
          <li key={`${row.source}:${row.message}`}>
            <strong>{row.message}</strong><code>{row.source}</code><span>{format.format(row.count)} {row.count === 1 ? 'report' : 'reports'}</span>
            <span className="muted">First <time dateTime={row.firstSeen}>{dateLabel.format(new Date(row.firstSeen))}</time> · Last <time dateTime={row.lastSeen}>{dateLabel.format(new Date(row.lastSeen))}</time></span>
          </li>
        ))}</ul>}
      </section>
    </>}
  </section>
}
