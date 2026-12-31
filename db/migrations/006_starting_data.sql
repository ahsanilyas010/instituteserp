-- Institutify 006: starting data. No prices and no school names, here or anywhere in this repository.
set local search_path = institutify, extensions;

insert into institutify_platform.modules (key, name, live) values
  ('core','Structure, students, contacts, roles, history, export', true),
  ('student_attendance','Student attendance and teacher app', true), ('fees','Fees, cash, expenses, closings', false),
  ('parent_app','Parent app', false), ('messaging','WhatsApp and SMS', false), ('staff_day','Staff attendance, leave, EOD', false),
  ('academics','Diary, marks, report cards', false), ('payroll','Payroll', false), ('inventory','Inventory', false);
-- Package names and contents are placeholders until the seller decides.
insert into institutify_platform.packages (key, name) values ('essential','Essential'), ('standard','Standard'), ('complete','Complete');
insert into institutify_platform.package_modules (package_key, module_key)
select 'essential', unnest(array['core','student_attendance','fees','parent_app']) union all
select 'standard',  unnest(array['core','student_attendance','fees','parent_app','messaging','staff_day','academics']) union all
select 'complete',  key from institutify_platform.modules;

insert into permissions (key, module_key, works_read_only, sort_order, label) values
  ('students.read','core',true,10,'See students and class lists'),
  ('students.manage','core',false,11,'Admit, edit, move and import students'),
  ('contacts.read','core',true,12,'See guardians and phone numbers'),
  ('attendance.read','student_attendance',true,20,'See attendance'),
  ('attendance.take','student_attendance',false,21,'Mark attendance'),
  ('attendance.correct','student_attendance',false,22,'Correct attendance on any day'),
  ('classes.manage','core',false,30,'Set up classes, sections, teachers and holidays'),
  ('structure.manage','core',false,31,'Add branches and campuses'),
  ('branch.read','core',true,32,'See branches and campuses'),
  ('staff.read','core',true,40,'See staff and their roles'),
  ('staff.manage','core',false,41,'Add staff and give sign-in links'),
  ('roles.manage','core',false,42,'Change what each role may do'),
  ('settings.manage','core',false,43,'Change the school''s rules and details'),
  ('audit.read','core',true,50,'Read the history of changes'),
  ('export.full','core',true,51,'Download everything'),
  ('support.grant','core',true,52,'Let the support team look, for a day at most'),
  ('money.read','fees',true,60,'See fees and cash'), ('challans.issue','fees',false,61,'Issue challans'),
  ('challans.cancel','fees',false,62,'Cancel challans'), ('payments.receive','fees',false,63,'Receive payments'),
  ('expenses.enter','fees',false,64,'Enter expenses'), ('expenses.approve','fees',false,65,'Approve expenses'),
  ('cash.confirm','fees',true,66,'Confirm cash handed over'), ('cash.close','fees',true,67,'Close the cash day');

insert into role_templates (role_key, role_name, own_classes, permission_key)
select 'owner','Owner / CEO', false, key from permissions where key <> 'payments.receive' union all
select 'principal','Principal', false, unnest(array['branch.read','students.read','contacts.read','attendance.read','attendance.correct','staff.read',
  'money.read','expenses.enter','expenses.approve','cash.close','cash.confirm']) union all
select 'admin','Admin', false, unnest(array['branch.read','students.read','students.manage','contacts.read','attendance.read','attendance.take',
  'attendance.correct','classes.manage','staff.read','staff.manage','money.read','challans.issue',
  'challans.cancel','payments.receive','expenses.enter','cash.close','cash.confirm']) union all
select 'accountant','Accountant', false, unnest(array['branch.read','students.read','contacts.read','money.read','challans.issue',
  'challans.cancel','payments.receive','expenses.enter','cash.close','cash.confirm']) union all
select 'teacher','Teacher', true, unnest(array['students.read','attendance.read','attendance.take']) union all
select 'reviewer','Independent reviewer', false, unnest(array['branch.read','money.read','audit.read']);

-- live = something in the product obeys it today. The others wait for their phase and are not shown.
insert into setting_definitions (key, kind, default_value, choices, min_value, max_value, live, sort_order, label, help) values
  ('school.academic_year','text',null,null,null,null,true,1,'Academic year','For example 2026-27. New sections and imports use it.'),
  ('school.days_off','choice',null,'{none,sunday,saturday_sunday,friday,friday_saturday}',null,null,true,2,'Weekly days off','No attendance is expected on these days.'),
  ('school.reviewer','choice',null,'{named,none}',null,null,true,3,'Independent reviewer',
     'Someone outside the office who reads the history. With none, the system still keeps an honest record, but nobody checks the owner.'),
  ('attendance.accept_days','number','3',null,0,30,true,10,'Days a teacher can be late with attendance','After this, the office has to be asked.'),
  ('attendance.mark_all','boolean','false',null,null,null,true,11,'"Mark all present" button',
     'Quicker, but it makes it easy to mark an absent student present by mistake.'),
  ('attendance.absence_delay_minutes','number','15',null,0,240,false,12,'Wait before telling parents',null),
  ('fees.late_fine_method','choice','"none"','{none,flat,per_day}',null,null,false,20,'Late fine',null),
  ('fees.late_fine_amount','number','0',null,0,null,false,21,'Late fine in rupees',null),
  ('fees.due_day','number',null,null,1,28,false,22,'Day of the month fees are due',null),
  ('fees.auto_monthly_run','boolean','false',null,null,null,false,23,'Make challans by itself every month',null),
  ('cash.deposit_within_days','number','1',null,0,30,false,24,'Working days to bank the cash',null),
  ('staff.late_pay_rule','choice','"show_only"','{show_only,deduct_after_count}',null,null,false,30,'Late arrival and pay',null),
  ('eod.missing_rule','choice','"admin_decides"','{admin_decides,excuse}',null,null,false,31,'Missing end-of-day report',null),
  ('parent.language','choice','"en_ur"','{en,ur,en_ur}',null,null,false,40,'Parent app language',null);
