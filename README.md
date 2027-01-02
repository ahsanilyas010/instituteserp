# Institutify

One system for many schools. Each school has its own web address, people, roles, rules and records, and cannot see that another school exists.

Start with [docs/user-flow.md](docs/user-flow.md): who arrives how, what each person sees, and what is built now or later.

## What works in this version

- Opening a school, and the owner's one-time sign-in link.
- Sign-in for staff, and each school's own roles, rights and dated rules. Every change needs a reason.
- Classes, sections, campuses, holidays, staff, and which teacher has which class.
- Students and guardians, moving and leaving, and import from the school's own Excel or CSV file.
- Attendance on a teacher's phone, kept on the phone without a signal and sent once when it is back. The office sees who has not sent it, and corrects marks with a reason.
- Class lists, downloads, a full export for the owner, and a history that nobody can edit.

- Fees: prices by class, campus or section, discounts, monthly and single challans, old dues, cash and bank payments, receipts, late fines, waivers.
- Cash: each person's own cash, handovers, expenses with approval steps, daily and monthly closing. Nobody approves their own request, and nothing is deleted.

Not started: the seller's own screens, a screen for support access, parent sign-in, messages, documents and logos, two-step sign-in.

## Run it on your computer

Needs Node 22 or newer and Postgres 16 or newer.

```sh
npm ci
cp .env.example .env.local                       # then fill it in
export DATABASE_ADMIN_URL=postgres://you:secret@127.0.0.1:5432/institutify_dev
npm run db:migrate
psql "$DATABASE_ADMIN_URL" -c '\password institutify_app'   # the web server's password, for DATABASE_URL
npm run db:demo                                  # two made-up schools; prints their sign-in
npm run dev                                      # http://cedar.localhost:3000
```

## Tests

| Command | What it proves |
|---|---|
| `npm run test:unit` | The phone's waiting list, reading Excel lists, passwords, school from the address |
| `npm run test:db` | Rights, money rules, and that school B sees and changes nothing of school A. It finds every table and function by itself, so a new one fails until it is covered |
| `npm run build && npm run test:web` | One school from the seller's command to the first attendance, and a month of fees and cash, through the real pages |
| `npm run build && npm run test:phone` | A real browser with no signal, and a picture of each screen. First: `npx playwright install chromium` |

The database tests use `TEST_ADMIN_URL`, a role that may create databases and roles. They make and drop databases named `inst_test_…`. Never point it at a live server. GitHub runs all of them on Postgres 17 for each pull request.

## Put it online

1. Make a Supabase project for Institutify alone. Do not share one with another app.
2. In Project Settings, Data API: leave the `institutify` schemas out of the exposed schemas. The app does not use that API.
3. From your own computer, with the project's direct or session connection as `DATABASE_ADMIN_URL`: `npm run db:migrate`, then set a long password for `institutify_app` as above.
4. On the web host set only `ROOT_DOMAIN` and `DATABASE_URL`: the transaction pooler, port 6543, with the user name `institutify_app.<project ref>`. Never put the admin connection there.
5. Point `*.<ROOT_DOMAIN>` and `<ROOT_DOMAIN>` at the web host, in a region next to the database.
6. Before real students are entered: daily backups on, and one restore tried.

Open a school. The command prints a one-time link for the owner:

```sh
ROOT_DOMAIN=app.example npm run school:open -- --name "Cedar Grove School" --slug cedar --owner "Name" --email owner@school.example --seller "Your name"
```

A migration that has run anywhere is never edited. Add a new numbered file.

## How it is built

- **Three schemas.** `institutify` holds each school's tables, `institutify_core` the rules and sign-in secrets, `institutify_platform` the seller's side. They touch nothing in `public`.
- **The database decides.** The web server's role can only read, one person at a time, through row level security. Every write is a database function that checks that person's rights, so a mistake in a page cannot open another school.
- **Sign-in belongs to one school.** The app keeps its own logins and does not use Supabase Auth. With one shared account per email, an admin at one school could reset the password of someone who also works at another. The cost: we look after sign-in ourselves.
- **No email is needed.** The office gives each person a one-time link, for example on WhatsApp.
- **Support has no back door.** The seller's staff see a school only while its owner allows it, for a set time, and it is written in the school's history.
- **Rules have dates.** Changing a rule never changes the past.
