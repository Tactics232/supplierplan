# Break supervisions held despite an absence are shown as their own rows

On 2026-11-04 FiB and FiL were at a workshop and entered as absent 8:00–11:50, but
were still allowed to do break supervisions. The printed Untis plan lists them
(FiB `0/1 H 1 Pausenaufsicht`, FiL `3/4 H 1 Trotz Absenz`); the board showed
neither, so the duty was invisible in the staff room.

Cause: when an absent teacher keeps their **own** supervision, nobody replaces
anybody and Untis creates **no substitution record**. `getSubstitutions` does not
contain it at all (scan 01.09.–13.11.2026: 810 entries, none dropped by our
filters, no "Trotz Absenz" text or type anywhere). `weekly/data` shows it as a
plain `BREAKSUPERVISION`; the monitor view does not list supervisions. The Untis
printout only knows it because it joins absence and supervision internally.

We reconstruct that join: for every teacher with a monitor absence entry, fetch
their `weekly/data` (one call each, typically 5–12 per day) and show every
**regular** supervision that **starts inside an absence window or ends directly
before one** (gap ≤ 5 min) as a row `Aufsicht · <teacher> · Trotz Abs. · <room>`
in the teacher's own block.

Decisions taken with it:

- **"Directly before" counts, "directly after" does not.** Matches the Untis
  printout: FiB's 7:45 supervision before an 8:00 absence is listed, FiL's 11:50
  supervision right after an absence ending 11:50 is not. The school confirmed this
  is the wanted behaviour.
- **Only regular supervisions.** A substituted one (`SUBSTITUTION`) is already in
  `getSubstitutions` and shown as `X→Y`; lessons are out of scope.
- **Own art `despite`**, styled like `pause` (same stripe/colour, legend unchanged),
  label `Trotz Abs.` / compact `T`. The teacher is not struck through — they are
  there for this duty.
- **Monitor mode only**, since the absence windows come from the monitor. Weekly
  mode has no real windows to anchor on.
- **Soft failure**: missing rows plus a log line, the rest of the plan stays.
- **Switchable** via `SHOW_SUPERVISION_DESPITE_ABSENCE` (default `true`).
