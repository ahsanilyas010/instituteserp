// Reading the lists that schools already have.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cell, guess, parseCsv, safeCell, split, splitClass, toDate, toGender, toRows } from '../../src/lib/sheet.ts'

test('columns are recognised by many names', () => {
  assert.deepEqual(guess(['GR No', 'Student Name', 'Father Name', 'Class', 'Sec', 'Contact No', 'DOB', 'Gender', 'Date of Admission'], null),
    { phone: 'Contact No', born: 'DOB', admitted: 'Date of Admission', gender: 'Gender', father: 'Father Name', section: 'Sec', class: 'Class', admission_no: 'GR No', name: 'Student Name' })
  const g = guess(['Adm #', 'Name', "Father's Phone", "Father's Name", 'Grade'], null)
  assert.deepEqual([g.admission_no, g.name, g.phone, g.father, g.class], ['Adm #', 'Name', "Father's Phone", "Father's Name", 'Grade'])
})
test('what the school chose last time wins over a guess', () => {
  assert.equal(guess(['Name', 'Nick name', 'Class'], { name: 'Nick name' }).name, 'Nick name')
  assert.equal(guess(['Name', 'Class'], { name: 'Gone' }).name, 'Name')
})
test('the heading row is found under a title, and row numbers match the file', () => {
  const r = split([['Student list 2026', '', ''], ['', '', ''], ['No', 'Name', 'Class'], ['1', 'Zoya', '5'], ['', '', ''], ['2', 'Umar', '5']])
  assert.deepEqual(r.headers, ['No', 'Name', 'Class']); assert.deepEqual(r.body.map((b) => b.n), [4, 6])
  assert.deepEqual(split([['Name', '', 'Name']].map((x) => [...x, 'Class'])).headers, ['Name', 'Column 2', 'Name (2)', 'Class'])
  assert.equal(split([['one', 'two']]), null)
})
test('dates are read day first or month first as told, and an unreadable one is left to be shown', () => {
  assert.equal(toDate('1/4/2026', true), '2026-04-01'); assert.equal(toDate('1/4/2026', false), '2026-01-04')
  assert.equal(toDate('01-04-19', true), '2019-04-01'); assert.equal(toDate('3 Apr 2018', true), '2018-04-03'); assert.equal(toDate('3-April-2018', true), '2018-04-03')
  for (const bad of ['31/2/2020', 'spring', '45/45/2020', '']) assert.equal(toDate(bad, true), bad)
  assert.equal(cell(new Date('2019-05-06T00:00:00Z')), '2019-05-06')
})
test('class and section in one cell are taken apart', () => {
  for (const [v, want] of [['5-A', ['5', 'A']], ['5 A', ['5', 'A']], ['5A', ['5', 'A']], ['Class 5 (A)', ['Class 5', 'A']], ['KG', ['KG', '']], ['Nursery', ['Nursery', '']], ['10', ['10', '']], ['Prep-B', ['Prep', 'B']], ['5 Blue', ['5', 'Blue']]]) assert.deepEqual(splitClass(v), want, v)
})
test('CSV files with quotes, semicolons and Windows line ends', () => {
  assert.deepEqual(parseCsv('\uFEFFa,b\r\n"x, y","say ""hi"""\r\n'), [['a', 'b'], ['x, y', 'say "hi"'], ['']])
  assert.deepEqual(parseCsv('a;b\n1;2'), [['a', 'b'], ['1', '2']])
})
test('rows come out complete, with the default admission date where the file has none', () => {
  const headers = ['No', 'Name', 'Class', 'Joined', 'Sex']
  const [a, b] = toRows(headers, [{ n: 2, cells: ['7', 'Zoya', '5-B', '1/8/2025', 'F'] }, { n: 3, cells: ['8', 'Umar', '5-B', '', 'boy'] }], { admission_no: 'No', name: 'Name', class: 'Class', admitted: 'Joined', gender: 'Sex' }, { dayFirst: true, admitted: '2026-04-01' })
  assert.deepEqual([a.class, a.section, a.admitted, a.gender], ['5', 'B', '2025-08-01', 'female']); assert.deepEqual([b.admitted, b.gender], ['2026-04-01', 'male'])
  assert.equal(toGender('x'), 'x')
})
test('a downloaded cell cannot run as a formula, and phone numbers stay as they are', () => {
  assert.equal(safeCell('=HYPERLINK("x")'), `'=HYPERLINK("x")`); assert.equal(safeCell('@x'), "'@x"); assert.equal(safeCell('+923000000001'), '+923000000001'); assert.equal(safeCell(null), '')
})
