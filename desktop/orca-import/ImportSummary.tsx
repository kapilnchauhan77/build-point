import { Checkbox } from '@/components/ui/checkbox'
import type {
  ExistingImport,
  ImportCandidate,
  ImportReport
} from '#shared/build-point/orca-archive'

function count(value: number, name: string) {
  return `${value.toLocaleString()} ${name}${value === 1 ? '' : 's'}`
}

export function ImportDetails({ report }: { report: ImportReport }) {
  const warnings = [
    report.linked && 'Only locally saved data from this cloud-linked profile is available.',
    report.legacy && 'This profile uses the older JSON format.',
    report.otherProjects > 0 &&
      `${count(report.otherProjects, 'project or folder')} skipped. Check missing folders and remote connections.`,
    report.unassigned > 0 &&
      `${count(report.unassigned, 'chat')} skipped because ownership is unclear or shared.`,
    report.incomplete > 0 && `${count(report.incomplete, 'conversation')} with partial history.`,
    report.previews > 0 &&
      `${count(report.previews, 'terminal chat')} shown as saved previews only.`,
    report.empty > 0 && `${count(report.empty, 'thread')} without saved messages.`,
    report.unsupported > 0 &&
      `${count(report.unsupported, 'record')} in an unsupported format or another profile.`,
    report.attachment > 0 && `${count(report.attachment, 'attachment')} unavailable.`,
    report.configWarnings > 0 &&
      'Some preference files were unreadable. Saved profile preferences were used where possible.'
  ].filter((value): value is string => typeof value === 'string')
  return (
    <div className="space-y-2 text-sm text-muted-foreground">
      <p className="leading-relaxed">
        {[
          count(report.projects, 'project'),
          ...(report.folders ? [count(report.folders, 'folder')] : []),
          count(report.threads, 'chat'),
          ...(report.rooms ? [count(report.rooms, 'group thread')] : []),
          count(report.messages, 'message'),
          count(report.settings, 'setting')
        ].join(' · ')}
      </p>
      {report.providers.length > 0 && (
        <p className="break-words">Provider preferences · {report.providers.join(', ')}</p>
      )}
      {report.accounts.length > 0 && (
        <details>
          <summary className="cursor-pointer text-foreground">
            {count(report.accounts.length, 'account')} to reconnect
          </summary>
          <ul className="mt-1 space-y-1 pl-4">
            {report.accounts.map((a, i) => (
              <li key={i}>
                {a.provider} · {a.label}
              </li>
            ))}
          </ul>
        </details>
      )}
      {report.paths.length > 0 && (
        <details>
          <summary className="cursor-pointer text-foreground">Review project folders</summary>
          <ul className="mt-1 space-y-1 pl-4 font-mono text-xs">
            {report.paths.map((path) => (
              <li key={path} className="break-all">
                {path}
              </li>
            ))}
          </ul>
        </details>
      )}
      <details>
        <summary className="cursor-pointer text-foreground">What stays behind</summary>
        <p className="mt-1 leading-relaxed">
          {count(report.skippedSettings, 'setting')} outside the portable set. Security approvals,
          cloud identities, secrets, running terminals, hooks, automated jobs and sharing links stay
          in Orca. Saved chats can include closed or hidden conversations. Full terminal transcripts
          and drafts stay with their original apps.
          {report.bots > 0 && ` History is saved for bots without starting them.`}
        </p>
      </details>
      {warnings.length > 0 && (
        <ul className="space-y-1 border-l-2 border-border pl-3 text-xs leading-relaxed">
          {warnings.map((text) => (
            <li key={text}>{text}</li>
          ))}
          {!!report.unavailable.length && (
            <li className="break-words">{report.unavailable.join(', ')}</li>
          )}
        </ul>
      )}
    </div>
  )
}

export function ImportSummary({
  profile,
  selected,
  onToggle
}: {
  profile: ImportCandidate | ExistingImport
  selected: boolean
  onToggle: () => void
}) {
  return (
    <section className="space-y-1.5 py-3 first:pt-0 last:pb-0">
      <div className="flex items-center gap-2">
        {!profile.existing && (
          <Checkbox strongEdge id={profile.id} checked={selected} onCheckedChange={onToggle} />
        )}
        <label className="min-w-0 flex-1 break-words text-sm font-medium" htmlFor={profile.id}>
          {profile.name}
        </label>
        {profile.existing && (
          <span className="text-xs text-muted-foreground">Already imported</span>
        )}
      </div>
      {!profile.existing && (
        <div className="pl-6">
          <ImportDetails report={profile.report} />
        </div>
      )}
    </section>
  )
}
