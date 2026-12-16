-- Email capture is removed (ADR-023, contract-only change): no mailbox is linked, no email is read or forwarded,
-- and the review queue is fed by CSV statements only. Drops the connection, message, run and sender-rule tables,
-- their functions, the review queue's message columns and the household forwarding address. Items, amount history
-- and tasks the old capture tagged `email` are re-tagged: items and history as statement (csv) finds, tasks as
-- renewal reminders.

-- Review queue: CSV only.
delete from extracted_items where source = 'email';
delete from applied_changes where origin = 'email';
alter table extracted_items drop constraint extracted_items_message_fk;
drop index if exists extracted_items_message_uq;
alter table extracted_items drop column message_id, drop column message_meta, drop column model_id;
alter table extracted_items drop constraint extracted_items_source_check;
alter table extracted_items add constraint extracted_items_source_check check (source = 'csv');
alter table applied_changes drop constraint applied_changes_origin_check;
alter table applied_changes add constraint applied_changes_origin_check
  check (origin in ('csv','proposal','user','engine'));

-- Email pipeline and connections.
drop table ai_runs;
drop table email_messages;
drop table email_oauth_states;
drop table email_connections;
drop function email_connections_guard();
drop function app_email_oauth_consume(bytea, bytea);
drop function app_email_push_gmail(bytea);
drop function app_email_push_graph(uuid);
drop table sender_rules;

-- The forwarding address belonged to email capture.
alter table households drop column forwarding_token;

-- Provenance: `email` is no longer a source.
delete from item_amount_history h
  where h.source = 'email'
    and exists (select 1 from item_amount_history c
                where c.item_id = h.item_id and c.occurred_on = h.occurred_on and c.source = 'csv');
update item_amount_history set source = 'csv' where source = 'email';
alter table item_amount_history drop constraint item_amount_history_source_check;
alter table item_amount_history add constraint item_amount_history_source_check
  check (source in ('manual','csv','bank'));
update recurring_items set source = 'csv' where source = 'email';
alter table recurring_items drop constraint recurring_items_source_check;
alter table recurring_items add constraint recurring_items_source_check
  check (source in ('manual','csv','bank'));
update tasks set source = 'renewal' where source = 'email';
alter table tasks drop constraint tasks_source_check;
alter table tasks add constraint tasks_source_check
  check (source in ('user','engine','renewal','setup'));
