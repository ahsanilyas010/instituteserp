# Who uses Institutify, and what each person does

Written before the code, so the screens and the database serve the same people.

**What decides the flow:** the product is sold to a school, not to a person. So nobody signs up on their own. The seller opens a school, the school's owner sets the rules, the office adds the staff, and parents are let in by the student list. Everyone works at their own school's web address, and an address only ever shows one school.

```
Seller ──opens──> School ──owner sets──> branches, classes, roles, rules
                              │
                  Admin adds ─┼─> staff ──────> teachers mark attendance
                              └─> students ───> guardians ──> parents read (phase 3)
```

Labels: **[now]** is in this version. **[later: phase n]** is planned and not built.

---

## 1. Seller

**Arrives:** already employed by the company that sells Institutify. Never a member of a school.

| Step | What happens | |
|---|---|---|
| Opens a school | Gives the name, web address, package, owner's name and contact. The school starts in trial with its own copy of the roles, one branch, one campus. | [now, by command] |
| Hands it over | Gets one link for the owner. It works once and ends after 7 days. The seller never knows the owner's password. | [now] |
| Changes the state | Active, past due, read only, closed, always with a reason. Read only still lets the school read and export. | [now, by command] |
| Watches health | Counts and error codes per school, no names. | [later: phase 4] |
| Helps a school | Sees nothing until the owner allows it, for 24 hours at most, to read only. There is no emergency way in. | [now in the database, screen later: phase 4] |

**Each day:** checks which schools are stuck in setup and calls them.

## 2. School owner or CEO

**Arrives:** by the seller's one-time link, on the school's own address. Chooses a password. Lands on **Today**, which shows what is left to set up.

**First week**

1. Checks the school's name, phone and address, and picks its colour.
2. Adds branches and campuses. Each branch always has at least one campus.
3. Adds the admin and principal, and sends each a one-time link.
4. Looks at the roles and changes any that do not fit. Each change needs a reason.
5. Names an independent reviewer, or decides to have none.

**Each day:** opens Today. Sees how many students are present, which classes have not sent attendance, and what changed in the rules. Reads **History** when something looks odd.

**Only the owner:** changes roles, rules and settings, and takes the full export.

**Cannot:** edit history, approve their own spending, or change the owner role.

## 3. Principal

**Arrives:** by a one-time link from the owner.

**Each day**

1. **By the first hour:** Today shows classes that have not sent attendance. One tap opens the class.
2. **During the day:** looks up a student and calls a guardian from the student's page.
3. **When a mark was wrong:** corrects it with a reason. The old mark stays visible.

4. **Approvals:** decides on expenses, discounts and waivers up to the amount the owner set. Never on their own.

A principal limited to one branch or campus sees only that branch or campus. A principal may not take fees unless the owner switches it on.

## 4. Admin and accountant

**Arrives:** by a one-time link.

**First week (admin)**

1. Adds classes and sections for the year.
2. Adds teachers, and gives each their sections.
3. Brings in students from the school's own Excel file: choose the file, match the columns, see every problem by row, then post. Nothing is saved until all rows are right. The match is remembered for next time.

**Each day (admin)**

1. Admits a student, moves one to another section, or marks one as left. Class history is kept by itself.
2. Chases missing attendance.
3. Prints or downloads a class list or contact list.
4. Gives a new sign-in link to anyone who forgot a password.

## 4b. The money day (admin and accountant) [now]

**Once a month:** presses **Make challans**. Every student with a price gets one, nobody gets two, and the list says who was left out and why. Prints them by class.

**Each payment**

1. Finds the student. The page shows what is owed, what is late, and what brothers and sisters owe.
2. **Cash:** types the amount and gives the receipt. The money is now in that person's own cash. The receipt prints, or opens in WhatsApp with the words ready.
3. **Bank or wallet:** enters the bank's reference. It counts only after a different person finds it in the bank.

**During the day:** writes down each expense from their own cash. Asks for a discount, a waiver, or to take back a wrong receipt. Someone else decides.

**At the end:** hands cash over or banks it, counts what is left, and closes the day. A difference needs a reason. A handover stays in the giver's name until the receiver confirms.

**After the month:** closes it when every day, handover, transfer and expense is settled. The reviewer signs it.

**The owner first** sets the fee of each class, where money is kept, who approves which amount, and the old dues. All of it is under Fees, Set up.

Not yet: sending challans by itself, a monthly run without pressing the button, and matching a bank file [later].

An admin can never give someone more rights than the admin has, and can never make a sign-in link for such a person. Otherwise one admin could sign in as the owner.

## 5. Teacher

**Arrives:** by a one-time link, opened on their own phone. Adds the page to the home screen. Stays signed in on that phone.

**Each morning**

1. Opens the app. It shows only their own classes, with today's state.
2. Opens the class. Marks each student present, absent, late or on leave. There is no "mark all present" button, because the old problem was absent students marked present.
3. Presses **Submit**. It is refused while any student is unmarked.
4. **No signal?** The marks are kept on the phone and sent once when the signal returns. The screen says which of the two happened.

**Class teacher** marks the section. **Subject teacher** sees the list and the marks, and does not mark.

A class teacher can fix a mark on the same day, with a reason. After that, the office does it.

**Cannot see:** other classes, guardians' phone numbers (unless the school allows it), money.

## 6. Parent

**Arrives:** never signs up. The phone number on the student's record is the key. **[later: phase 3]**

1. Opens the school's address and enters the phone number.
2. Gets a one-time code. A number that is not on a student's record gets no code.
3. Sees their own children in that school, each with attendance, fees and receipts.

**Each day:** reads. The two things a parent does are to report a missing payment and to choose a language.

In this version the office records guardians and their numbers, so parents can be let in later without asking for anything again.

## 7. Independent reviewer

**Arrives:** by a one-time link from the owner. Reads **History** and the money pages, without students' names, and signs the closed month as checked. Changes nothing else.

---

## Rules that hold for everyone

- **One address, one school.** Signing in at one school does nothing at another, even for the same person with the same email.
- **Every person has their own sign-in.** Two people sharing a job get two.
- **The database decides, not the screen.** A hidden button is only a convenience. Every rule above is refused in the database too, and tested there.
- **What a school pays decides what it can do, never what it can see.**
