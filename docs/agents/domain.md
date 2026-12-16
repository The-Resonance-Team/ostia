# Domain documentation

Ostia is a multi-context monorepo. Read the glossary for the context you are
working in, and read the relevant decisions before proposing a change to that
area's design.

## Before exploring, read these

- `GLOSSARY-MAP.md` at the root: it indexes every context. Read it first,
  then the root `GLOSSARY.md` and each context glossary your task touches.
- `GLOSSARY.md`: vocabulary shared across product and contexts.
- `docs/adr/`: repo-level architecture decisions. A context may keep its own
  decisions under `<context>/docs/adr/`.

If a glossary or ADR directory does not exist, proceed silently. Do not flag
its absence or propose creating it upfront: contexts create their `GLOSSARY.md`
lazily, when terms actually get resolved.

## File structure

Multi-context monorepo (the presence of `GLOSSARY-MAP.md` at the root):

```text
/
├── GLOSSARY-MAP.md                   ← index of all contexts
├── GLOSSARY.md                       ← shared system vocabulary
├── docs/adr/                         ← repo-level decisions
└── apps/
    └── api/
        ├── GLOSSARY.md               ← api-scoped vocabulary, when needed
        └── docs/adr/                 ← api-scoped decisions, when needed
```

## When working in a context

1. Read `GLOSSARY-MAP.md` to find the contexts your task touches.
2. Read each relevant context's `GLOSSARY.md`, plus the root glossary.
3. Check `docs/adr/` and the context's own `docs/adr/` for decisions already
   taken.

## Use and maintain the vocabulary

Use a term as its glossary defines it. If the user's meaning conflicts with
that definition, surface the difference and resolve it before changing the
model.

When a term is resolved, update the owning glossary at that point. Define what
the concept is in one or two sentences. Bold other glossary terms used in the
definition and list rejected synonyms under `_Avoid_` where useful. Keep
implementation details and decisions in the design document or an ADR.

## Record decisions selectively

An ADR belongs with the area that owns the decision. A repo-level ADR belongs
in `docs/adr/`, created only when a qualifying decision exists.

Record an ADR when the decision is hard to reverse, surprising without context,
and the result of a real trade-off. State the context, choice, and reason in a
short paragraph; add alternatives or consequences only when they help.

If a proposed change contradicts an ADR, name the conflict and resolve it
explicitly. If a decision is superseded, preserve its relevant rationale in the
replacement and mark the old one superseded; Git retains committed history.
