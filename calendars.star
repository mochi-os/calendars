# Mochi Calendars app
# Copyright © 2026 Mochisoft OÜ
# SPDX-License-Identifier: AGPL-3.0-only
# This file is part of Mochi, licensed under the GNU AGPL v3 with the
# Mochi Application Interface Exception - see license.txt and license-exception.md.

# A calendar is an entity of class calendar with a row here; an event is one
# iCalendar object, stored as text with the columns the views list and filter
# by. The app never parses iCalendar itself: core's mochi.ical functions parse,
# summarise and expand, and core's DAV engine serves the caldav/*path route
# over the dav/* functions at the end of this file.
#
# Four kinds of calendar: own (the user's events), subscription (an external
# ICS URL, polled, read-only), birthdays (derived from contacts, read-only,
# nothing stored) and linked (a calendar on another CalDAV server, reached
# through a connected account, synced both ways: pulled on a schedule and
# pushed on every write, with the server's version winning a conflict).

_PRODID = "-//Mochisoft//Mochi Calendars//EN"

# Bounds. An event's text; the bytes one subscription fetch may carry, which
# is as much as mochi.ical.parse reads; components in one object. There is no
# bound on how many events a person or a calendar holds: refusing a person's
# own calendar breaks it, where a large one only costs storage.
_ICS_MAXIMUM = 1048576
_SUBSCRIPTION_BYTES_MAXIMUM = 16777216
_COMPONENTS_MAXIMUM = 50
_PROPERTIES_MAXIMUM = 200
_VALUE_MAXIMUM = 65536
_PARAMETER_MAXIMUM = 1024
_SLUG_MAXIMUM = 128
_NAME_MAXIMUM = 100
_RANGE_MAXIMUM = 366 * 86400
# Occurrences one listing answers, and the share one event may take of them,
# so a series that repeats every minute cannot crowd out every other event.
_INSTANCES_MAXIMUM = 5000
_INSTANCES_SHARE = 500
# The occurrences core answers for one expansion, at most.
_EXPANSION_MAXIMUM = 10000
# How far a time with no zone can read from its UTC reading: the largest zone
# offset, either way. A stored start and finish are read in UTC, a listing in
# the user's zone.
_ZONE_OFFSET = 50400

# Polling a subscription: the interval starts at the base and doubles on every
# fetch that changes nothing, up to the maximum. A manual poll ignores it.
_POLL_BASE = 3600
_POLL_MAXIMUM = 86400

# A linked calendar is checked this often, the objects it pulls in one
# multiget, and how many multigets one sync runs before leaving the rest to
# the next. A check that finds nothing changed costs the other server one
# small request.
_LINK_POLL = 300
_LINK_BATCH = 50
_LINK_BATCHES = 20

# A linked calendar synced this recently is left alone when someone looks at
# it: opening the app, bringing it back to the foreground, or a CalDAV client
# checking the collection.
_LINK_FRESH = 60

# An address on another server longer than this is compared as it is
# (href_key): no real one comes near it.
_HREF_MAXIMUM = 4096

# Reminders are scheduled per occurrence this far ahead, an event's next few
# at most; a fired reminder and the calendar listing top them up. Only so many
# of a component's alarms are read: an object from a feed or another server
# can carry thousands.
_REMINDER_WINDOW = 30 * 86400
_REMINDER_PENDING = 10
_REMINDER_ALARMS = 20
_REMINDER_TOPUP = 20
# How far past the window a series' next occurrence is looked for: a rule can
# skip years, as one on the 29th of February does.
_REMINDER_REACH = 5 * 366 * 86400
_REMINDER_DEFAULT = 15
# The reminders an object that does not recur holds at once, its earliest: it
# can hold thousands of events, each with alarms. Each one that fires makes
# room for the next.
_REMINDER_SINGLE = 50

_COLOUR_DEFAULT = "#60a5fa"

# How long, in seconds, a request spends reading again the columns of stored
# objects that an upgrade left out of date (see events_refresh), before it
# answers: the rest wait for the requests after it.
_REFRESH_ROUND = 5

# The objects whose stored start, finish or end a summary that spans every
# occurrence can move: one holding an override, an extra date, a duration, a
# to-do or journal entry, or a second event.
_MOVABLE = "ics like '%RECURRENCE-ID%' or ics like '%RDATE%' or ics like '%DURATION%' or ics like '%BEGIN:VTODO%' or ics like '%BEGIN:VJOURNAL%' or length(ics) - length(replace(upper(ics), 'BEGIN:VEVENT', '')) > 12"

# An object for asking core whether its summary spans every occurrence: a
# one-off event whose occurrence an override moves a month on. A core that
# spans them answers the override's finish, 11:00 UTC on 1 February 2000; one
# that reads the first event alone answers the event's own, an hour after its
# start on 1 January.
_SPAN_PROBE = "\r\n".join(["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:" + _PRODID,
	"BEGIN:VEVENT", "UID:probe", "DTSTAMP:19700101T000000Z", "DTSTART:20000101T100000Z", "DTEND:20000101T110000Z", "END:VEVENT",
	"BEGIN:VEVENT", "UID:probe", "DTSTAMP:19700101T000000Z", "RECURRENCE-ID:20000101T100000Z", "DTSTART:20000201T100000Z", "DTEND:20000201T110000Z", "END:VEVENT",
	"END:VCALENDAR", ""])
_SPAN_FINISH = 949402800

# A copy a linked calendar's server is still to delete is tried at each sync,
# and let go when it still cannot be deleted this long after it was queued:
# the pull then brings it in, so nothing on the server is lost.
_DELETION_AGE = 3 * 86400

# How long a write the other server answers as locked, too early, failed on a
# dependency or in conflict is held to be pushed again (see linked_held), from
# the first such answer to that version: past it, the answer is taken as the
# server's refusal of the object.
_HOLD_MAXIMUM = 86400

# The pushes of an event whose answers are not known that are remembered, its
# latest (linked_sending).
_PUSHED_MAXIMUM = 8

# The properties a server may stamp on an object as it stores it, which a
# version this calendar pushed can come back with changed (linked_fingerprint).
_STAMPED = ["DTSTAMP", "LAST-MODIFIED", "CREATED", "SEQUENCE"]

# How long an alarm of an occurrence that has reminded is remembered past its
# due (schedule_reminder): longer than the clocks of any zone ever move, and
# than any zone's clock reads from UTC, as a floating occurrence's due is
# kept by its reading (fired_key).
_FIRED_RETENTION = 86400

# A change in the log is kept this long after the event is deleted.
_TOMBSTONE_RETENTION = 7776000
# Events removed per statement when many go at once, well inside SQLite's
# parameter limit.
_REMOVE_BATCH = 500

def database_upgrade(version):
	if version == 2:
		# A linked calendar: the connected account it syncs through and the
		# collection it mirrors; on each event, the object's address and
		# version on the other server, and whether a write is still to push.
		# Guarded per column, so a database created with them already there
		# and a partly applied run both pass.
		calendars = [c["name"] for c in mochi.db.table("calendars")]
		for column, definition in [("account", "text not null default ''"), ("collection", "text not null default ''")]:
			if column not in calendars:
				mochi.db.execute("alter table calendars add column " + column + " " + definition)
		events = [c["name"] for c in mochi.db.table("events")]
		for column, definition in [("href", "text not null default ''"), ("remote", "text not null default ''"), ("dirty", "integer not null default 0")]:
			if column not in events:
				mochi.db.execute("alter table events add column " + column + " " + definition)
	if version == 3:
		# A linked calendar whose collection the other server does not let
		# this account write: read-only here too.
		if "readonly" not in [c["name"] for c in mochi.db.table("calendars")]:
			mochi.db.execute("alter table calendars add column readonly integer not null default 0")
	if version == 4:
		# Reminders keyed by the moment they fall due as well as the
		# occurrence, so each of an event's reminders has its own row and its
		# job can be cancelled. The rows are rebuilt from the scheduler's own
		# jobs, which takes in the jobs earlier edits left behind: one for an
		# event that is gone or a reminder the event no longer has is
		# cancelled, as is a second job for the same moment.
		if "due" not in [c["name"] for c in mochi.db.table("reminders")]:
			mochi.db.execute("drop table reminders")
			# The table as this step laid it; step 12 adds the zone.
			mochi.db.execute("create table if not exists reminders ( event text not null, instance integer not null, due integer not null, schedule integer not null default 0, primary key ( event, instance, due ) )")
			offsets = {}
			for job in mochi.schedule.list():
				if job.event != "schedule_reminder":
					continue
				event = job.data.get("event", "")
				instance = int(job.data.get("instance", 0))
				if event not in offsets:
					row = mochi.db.row("select ics from events where id=? and component='VEVENT'", event)
					alarms = event_alarms(mochi.ical.parse(row["ics"]) or {}) if row else []
					offsets[event] = [alarm["offset"] for alarm in alarms if alarm.get("related") == "start"]
				if job.due - instance not in offsets[event] or mochi.db.exists("select 1 from reminders where event=? and instance=? and due=?", event, instance, job.due):
					job.cancel()
					continue
				mochi.db.execute("insert into reminders ( event, instance, due, schedule ) values ( ?, ?, ?, ? )", event, instance, job.due, job.id)
	if version == 5:
		# Each event with an alarm is scheduled again: earlier versions never
		# scheduled the reminders of events further away than the window when
		# written, of a series whose next occurrence lay beyond it, or of alarms
		# after the start or at a fixed time, and put one relative to the end at
		# the start.
		for row in mochi.db.rows("select * from events where component='VEVENT' and ics like '%BEGIN:VALARM%' and ( recurring=1 or finish>=? )", mochi.time.now()):
			database_reschedule(row)
	if version == 6:
		# A changed occurrence reminds by its own alarms, not the series': each
		# series with an alarm is scheduled again, dropping the reminders earlier
		# versions scheduled from the series for occurrences that change them.
		for row in mochi.db.rows("select * from events where component='VEVENT' and recurring=1 and ics like '%BEGIN:VALARM%'"):
			database_reschedule(row)
	if version == 7:
		# Every event write replaces the event's change row, found by event.
		mochi.db.execute("create index if not exists changes_event on changes( event )")
	if version == 8:
		# When each event's last occurrence finishes, worked out once as it is
		# written rather than by expanding every series whenever the list view
		# asks where the events end.
		if "ends" not in [c["name"] for c in mochi.db.table("events")]:
			mochi.db.execute("alter table events add column ends integer not null default 0")
		mochi.db.execute("update events set ends=max(start, finish) where recurring=0")
		for row in mochi.db.rows("select id, ics, component, start, finish, recurring from events where recurring=1"):
			mochi.db.execute("update events set ends=? where id=?", event_ends(row["ics"], row), row["id"])
	if version == 9:
		# Where each calendar publishes on other networks, and the copy of
		# each event there (the federation plan, phase 30).
		mochi.db.execute("create table if not exists publish ( calendar text not null, account text not null, created integer not null, primary key ( calendar, account ) )")
		mochi.db.execute("create table if not exists copies ( event text not null, account text not null, address text not null, network text not null, remote text not null, url text not null default '', created integer not null, primary key ( event, account ) )")
		mochi.db.execute("create index if not exists copies_remote on copies( account, remote )")
	if version == 10:
		# Nothing publishes by itself any more, so the calendars' lists go.
		mochi.db.execute("drop table if exists publish")
	if version == 11:
		# Nor does a shared event follow its copies any more: a share hands
		# over a copy of the event, tied to nothing, so the record of where
		# each event's copies are goes. The copies stay where they are.
		mochi.db.execute("drop table if exists copies")
	if version == 12:
		# Each reminder records the zone it was scheduled in, so a change of
		# the user's zone reschedules the all-day and floating events whose
		# times it moves. The column is laid alone: a step rolls back whole
		# when anything in it fails, and still counts as run, so a column
		# laid beside work that can fail would be lost for good and every
		# read of it fail.
		if "zone" not in [c["name"] for c in mochi.db.table("reminders")]:
			mochi.db.execute("alter table reminders add column zone text not null default ''")
	if version == 13:
		# Laid on its own for the same reason: when an object the other
		# server refused is next pushed; the copies a linked calendar's server
		# is still to delete; the index the range query reads ends by. Step 8
		# laid ends beside work that can outrun a step's time limit, which
		# rolls the column back and still counts the step as run, so it is
		# laid here when missing, before the index reads it: each object's
		# end where it does not recur, and a series' found again after step
		# 14 (see events_refresh).
		events = [c["name"] for c in mochi.db.table("events")]
		if "ends" not in events:
			mochi.db.execute("alter table events add column ends integer not null default 0")
			mochi.db.execute("update events set ends=max(start, finish) where recurring=0")
		if "retry" not in events:
			mochi.db.execute("alter table events add column retry integer not null default 0")
		mochi.db.execute("create table if not exists deletions ( calendar text not null, href text not null, created integer not null default 0, primary key ( calendar, href ) )")
		mochi.db.execute("create index if not exists events_calendar_ends on events( calendar, ends )")
	if version == 14:
		# A subscription's alarms are its publisher's to set, so none is
		# scheduled any more: those scheduled before go.
		subscribed = "select id from events where calendar in ( select id from calendars where kind='subscription' )"
		for row in mochi.db.rows("select schedule from reminders where schedule>0 and event in ( " + subscribed + " )"):
			mochi.schedule.cancel(row["schedule"])
		mochi.db.execute("delete from reminders where event in ( " + subscribed + " )")
		# A series with more occurrences than one expansion reaches has no
		# known end, where step 8 took the last occurrence reached, and the
		# range query now leaves out the series that have ended: every
		# series' end is unknown, and so never hidden, until it is worked out
		# again (step 17).
		mochi.db.execute("update events set ends=-1 where recurring=1")
	if version == 15:
		# Each series' end was once worked out again here within a time
		# bound, which left those it did not reach unknown for good: step 17
		# marks them for the requests after it instead.
		pass
	if version == 16:
		# An end stored before its start, as an older core gave one, is put at
		# the start. The objects' spans, once read again here within a time
		# bound and from whatever summary the core gave, are read again from
		# step 17's marks.
		mochi.db.execute("update events set finish=start where finish!=0 and finish<start")
	if version == 17:
		# Each copy a linked calendar's server is still to delete keeps the
		# version it was, so a copy changed there since is never deleted; and
		# each object marks what of its columns is out of date, to be read
		# again a round per request (see events_refresh): the end of every
		# series step 14 left unknown, and every column of each object a
		# summary spanning every occurrence can move. Marking cannot fail, so
		# it rides with the columns.
		mochi.db.execute("create table if not exists deletions ( calendar text not null, href text not null, created integer not null default 0, remote text not null default '', primary key ( calendar, href ) )")
		if "remote" not in [c["name"] for c in mochi.db.table("deletions")]:
			mochi.db.execute("alter table deletions add column remote text not null default ''")
		if "stale" not in [c["name"] for c in mochi.db.table("events")]:
			mochi.db.execute("alter table events add column stale integer not null default 0")
		mochi.db.execute("create index if not exists events_stale on events( stale ) where stale!=0")
		mochi.db.execute("update events set stale=1 where recurring=1 and ends=-1")
		mochi.db.execute("update events set stale=stale|2 where " + _MOVABLE)
	if version == 18:
		# When the other server first answered that it could not take an
		# object's version yet (see linked_held), so a hold is measured from
		# that answer rather than from the edit.
		if "held" not in [c["name"] for c in mochi.db.table("events")]:
			mochi.db.execute("alter table events add column held integer not null default 0")
	if version == 19:
		# The fingerprints of the texts each event's pushes sent whose answers
		# are not known (linked_sending); whether a linked calendar's server
		# holds an object too large to read, kept apart from the sync's
		# failure so a sync that fails or skips its pull leaves it said, the
		# calendars a sync last marked so carried over (linked_large); and
		# each alarm of an occurrence that has reminded (schedule_reminder).
		if "pushed" not in [c["name"] for c in mochi.db.table("events")]:
			mochi.db.execute("alter table events add column pushed text not null default ''")
		if "large" not in [c["name"] for c in mochi.db.table("calendars")]:
			mochi.db.execute("alter table calendars add column large integer not null default 0")
		mochi.db.execute("update calendars set large=1, failure='' where kind='linked' and failure='too_large'")
		mochi.db.execute("create table if not exists fired ( event text not null, instance integer not null, due integer not null, primary key ( event, instance, due ) )")
	if version == 20:
		# Each alarm that has reminded is marked by whether it is kept by the
		# readings on the clock of a floating or all-day occurrence, which
		# step 19's record could not say (fired_key). Its rows say no more
		# than a day back, so the table is laid again empty.
		mochi.db.execute("drop table if exists fired")
		mochi.db.execute("create table if not exists fired ( event text not null, instance integer not null, due integer not null, floating integer not null default 0, primary key ( event, instance, due, floating ) )")

def database_create():
	mochi.db.execute("create table if not exists calendars ( id text not null primary key, identity text not null, slug text not null default '', kind text not null default 'own', colour text not null default '', url text not null default '', etag text not null default '', modified text not null default '', interval integer not null default 3600, next integer not null default 0, fetched integer not null default 0, failure text not null default '', version integer not null default 0, created integer not null default 0, updated integer not null default 0, account text not null default '', collection text not null default '', readonly integer not null default 0, large integer not null default 0 )")
	mochi.db.execute("create index if not exists calendars_identity on calendars( identity )")
	mochi.db.execute("create unique index if not exists calendars_identity_slug on calendars( identity, slug )")
	# ics holds the object's iCalendar text; the rest are read from it when it
	# is written, for listing and the CalDAV time-range prefilter. start and
	# finish span every occurrence it holds; finish is 0, open-ended, when any
	# of it recurs, and both are 0 for an object with no times, a to-do with
	# no start. ends is when its last occurrence finishes, -1 for a series
	# with no end. retry is when an object the other server refused before it
	# ever took it, answered as one to wait for (linked_held), or holds a
	# version this one cannot read (linked_replace), is pushed again. held is
	# when the server first answered the version as one to wait for, 0 when it
	# has not. stale marks what of the columns is still to be read again from
	# the text (events_refresh). pushed holds the fingerprints of the texts the
	# event's pushes sent whose answers are not known (linked_sending).
	mochi.db.execute("create table if not exists events ( id text not null primary key, calendar text not null, identity text not null, slug text not null default '', uid text not null default '', etag text not null default '', ics text not null default '', component text not null default 'VEVENT', summary text not null default '', start integer not null default 0, finish integer not null default 0, allday integer not null default 0, recurring integer not null default 0, created integer not null default 0, updated integer not null default 0, href text not null default '', remote text not null default '', dirty integer not null default 0, ends integer not null default 0, retry integer not null default 0, stale integer not null default 0, held integer not null default 0, pushed text not null default '' )")
	mochi.db.execute("create index if not exists events_calendar_start on events( calendar, start )")
	mochi.db.execute("create index if not exists events_calendar_ends on events( calendar, ends )")
	mochi.db.execute("create index if not exists events_stale on events( stale ) where stale!=0")
	mochi.db.execute("create unique index if not exists events_calendar_slug on events( calendar, slug )")
	mochi.db.execute("create unique index if not exists events_calendar_uid on events( calendar, uid ) where uid != ''")
	# Every event write, latest per event, for -/events/changes; pruned holds
	# how far deletions have been forgotten.
	mochi.db.execute("create table if not exists changes ( id integer primary key autoincrement, identity text not null, calendar text not null, event text not null, deleted integer not null default 0, created integer not null default 0 )")
	mochi.db.execute("create index if not exists changes_identity on changes( identity, id )")
	mochi.db.execute("create index if not exists changes_event on changes( event )")
	mochi.db.execute("create table if not exists pruned ( identity text not null primary key, change integer not null default 0 )")
	# The token behind a calendar's ICS link, hash only: the link cannot be
	# shown again, only replaced.
	mochi.db.execute("create table if not exists links ( hash text not null primary key, calendar text not null, created integer not null default 0 )")
	mochi.db.execute("create unique index if not exists links_calendar on links( calendar )")
	reminders_create()
	# Each alarm of an occurrence that has reminded, so it never reminds
	# again: a timed occurrence's by its start and when the alarm fell due by
	# the clock, a floating or all-day one's by their readings on the clock,
	# marked floating (fired_key).
	mochi.db.execute("create table if not exists fired ( event text not null, instance integer not null, due integer not null, floating integer not null default 0, primary key ( event, instance, due, floating ) )")
	# One poll at a time per subscription.
	mochi.db.execute("create table if not exists polls ( calendar text not null primary key, token text not null, expires integer not null default 0 )")
	# The copies a linked calendar's server still holds of objects that went
	# from it, each with the version it was, deleted at its next sync
	# (linked_pending).
	mochi.db.execute("create table if not exists deletions ( calendar text not null, href text not null, created integer not null default 0, remote text not null default '', primary key ( calendar, href ) )")

# span_probe() -> bool: whether core's summary spans every occurrence of an
# object, an override moved past its event included, where an older one reads
# the object's first event alone (see _SPAN_PROBE).
def span_probe():
	summary = mochi.ical.summary(_SPAN_PROBE)
	return summary != None and summary.get("finish") == _SPAN_FINISH

# movable(ics) -> bool: whether a summary that spans every occurrence can give
# the object other columns than one that reads its first event alone, as
# _MOVABLE says in SQL.
def movable(ics):
	text = ics.upper()
	for marker in ("RECURRENCE-ID", "RDATE", "DURATION", "BEGIN:VTODO", "BEGIN:VJOURNAL"):
		if marker in text:
			return True
	return text.count("BEGIN:VEVENT") > 1

# events_refresh(): read again, for as long as _REFRESH_ROUND allows and at
# least one object a request, the columns of stored objects marked out of
# date (stale): 1, the end of a series step 14 left unknown, worked out from
# the columns stored; 2, every column the summary gives, with the end, which
# waits for a core whose summary spans every occurrence (span_probe), since
# an older one would give the same columns again, and an object written on
# such a core is marked so too (event_write). Each object is written only
# while its text is still the one read, so a write meanwhile wins; one whose
# columns move is logged as changed, for the clients that keep them. Text that
# no longer decodes keeps its columns, with nothing more to read.
def events_refresh():
	if not mochi.db.exists("select 1 from events where stale!=0"):
		return
	spanned = span_probe()
	deadline = mochi.time.now() + _REFRESH_ROUND
	marked = "stale!=0" if spanned else "stale!=0 and stale&1=1"
	done = 0
	# Each object read leaves the marked set: its mark is cleared, or a
	# write meanwhile set its own.
	while True:
		batch = mochi.db.rows("select id from events where " + marked + " order by random() limit 50")
		if not batch:
			return
		for candidate in batch:
			if done > 0 and mochi.time.now() >= deadline:
				return
			row = mochi.db.row("select * from events where id=? and " + marked, candidate["id"])
			if row:
				event_refresh(row, spanned)
			done += 1

# event_refresh(row, spanned): events_refresh for one object. Without a
# summary to read, from an older core or of text that no longer decodes, the
# end is worked out from the columns stored, as it was written.
def event_refresh(row, spanned):
	summary = mochi.ical.summary(row["ics"]) if spanned else None
	if not summary or not summary.get("component"):
		ends = event_ends(row["ics"], row) if row["stale"] & 1 else row["ends"]
		mochi.db.execute("update events set ends=?, stale=? where id=? and etag=?", ends, 0 if spanned else row["stale"] & 2, row["id"], row["etag"])
		return
	start, finish = event_span(summary)
	columns = {"component": summary["component"], "summary": summary.get("summary", ""), "start": start, "finish": finish,
		"allday": 1 if summary.get("allday") else 0, "recurring": 1 if summary.get("recurring") else 0}
	ends = event_ends(row["ics"], summary)
	if mochi.db.execute("update events set component=?, summary=?, start=?, finish=?, allday=?, recurring=?, ends=?, stale=0 where id=? and etag=?",
		columns["component"], columns["summary"], start, finish, columns["allday"], columns["recurring"], ends, row["id"], row["etag"]) == 0:
		return
	if [row[key] for key in columns] != [columns[key] for key in columns]:
		calendar_touch(row["calendar"], row["id"])

# database_reschedule(row): steps 5 and 6's scheduling, frozen with them:
# reminders_schedule as it stood when step 12 laid the reminders' zone, writing
# the table as those steps find it, without one. What it borrows reads no
# table.
def database_reschedule(row):
	for held in mochi.db.rows("select schedule from reminders where event=?", row["id"]):
		if held["schedule"] > 0:
			mochi.schedule.cancel(held["schedule"])
	mochi.db.execute("delete from reminders where event=?", row["id"])
	if row["component"] != "VEVENT":
		return
	holder = mochi.db.row("select kind from calendars where id=?", row["calendar"])
	if holder and holder["kind"] == "subscription":
		return
	tree = mochi.ical.parse(row["ics"])
	if not tree or not alarmed(tree):
		return
	text = reminders_text(row["ics"], tree)
	if not text:
		return
	now = mochi.time.now()
	state = {"now": now, "zone": reminder_zone(), "held": 0, "series": row["recurring"] == 1}
	zone = state["zone"]
	if row["recurring"] != 1:
		for occurrence in mochi.ical.instances(text, alarms=True, timezone=zone):
			for alarm in occurrence["alarms"]:
				database_remind(row, occurrence, alarm_due(alarm, occurrence), state, "at" in alarm)
		return
	pending = False
	relative = False
	listed = False
	fixed = []
	edge = now
	for reach in (86400, 7 * 86400, _REMINDER_WINDOW):
		limit = now + reach
		for occurrence in mochi.ical.instances(text, edge, limit, alarms=True, timezone=zone):
			listed = True
			for alarm in occurrence["alarms"]:
				if "at" in alarm:
					if alarm["at"] not in fixed:
						fixed.append(alarm["at"])
					continue
				relative = True
				if database_remind(row, occurrence, alarm_due(alarm, occurrence), state):
					pending = True
			if state["held"] >= _REMINDER_PENDING:
				break
		edge = limit
		if state["held"] >= _REMINDER_PENDING:
			break
	if not pending and (relative or not listed):
		beyond = now + _REMINDER_WINDOW
		found = False
		edge = beyond
		for reach in (7 * 86400, _REMINDER_REACH):
			for occurrence in mochi.ical.instances(text, edge, beyond + reach, alarms=True, timezone=zone):
				for alarm in occurrence["alarms"]:
					if "at" in alarm:
						if alarm["at"] not in fixed:
							fixed.append(alarm["at"])
					elif database_remind(row, occurrence, alarm_due(alarm, occurrence), state):
						found = True
				if found:
					break
			if found:
				break
			edge = beyond + reach
	for at in sorted([at for at in fixed if at >= now])[:_REMINDER_PENDING]:
		for reach in (86400, _REMINDER_REACH):
			occurrences = mochi.ical.instances(text, at, at + reach, alarms=True, timezone=zone)
			if occurrences:
				if {"at": at} in occurrences[0]["alarms"]:
					database_remind(row, occurrences[0], at, state, True)
				break

# database_remind(row, occurrence, due, state, fixed=False) -> bool:
# reminder_add for database_reschedule, frozen with it.
def database_remind(row, occurrence, due, state, fixed=False):
	if due < state["now"]:
		return False
	if not fixed and state["series"] and state["held"] >= _REMINDER_PENDING:
		return True
	if mochi.db.exists("select 1 from reminders where event=? and instance=? and due=?", row["id"], occurrence["start"], due):
		return True
	scheduled = mochi.schedule.at("schedule_reminder", {"event": row["id"], "instance": occurrence["start"], "zone": state["zone"]}, due)
	if mochi.db.execute("insert or ignore into reminders ( event, instance, due, schedule ) values ( ?, ?, ?, ? )", row["id"], occurrence["start"], due, scheduled.id if scheduled else 0) == 0:
		if scheduled:
			scheduled.cancel()
		return True
	if due <= state["now"] + _REMINDER_WINDOW:
		state["held"] += 1
	return True

# === Helpers ===

def slug_valid(s):
	if type(s) != "string" or not s or len(s) > _SLUG_MAXIMUM:
		return False
	for c in s.elems():
		if c not in "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789._~@+=-":
			return False
	return True

def property_name_valid(name):
	if type(name) != "string" or not name or len(name) > 64:
		return False
	for c in name.elems():
		if c not in "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-":
			return False
	return True

def colour_valid(colour):
	if type(colour) != "string" or len(colour) != 7 or not colour.startswith("#"):
		return False
	for c in colour[1:].elems():
		if c not in "0123456789abcdef":
			return False
	return True

# length(s) -> int: how many characters s holds. len counts UTF-8 bytes, so a
# limit a person types against, and every client counts in characters, is
# measured here.
def length(s):
	return len(list(s.codepoints()))

def name_input(a, key="name"):
	name = a.input(key, "").strip()
	if not name:
		a.error.label(400, "errors.name_is_required")
		return None
	if length(name) > _NAME_MAXIMUM or not mochi.text.valid(name, "name"):
		a.error.label(400, "errors.invalid_name")
		return None
	return name

def body_json(a):
	if not a.body:
		return None
	body = json.decode(a.body, None)
	return body if type(body) == "dict" else None

def islist(v):
	return type(v) in ("list", "tuple")

def property_value(component, name):
	for p in component.get("properties", []):
		if type(p) == "dict" and p.get("name") == name:
			return p.get("value", "")
	return ""

def property_set(component, name, value):
	kept = [p for p in component.get("properties", []) if type(p) == "dict" and p.get("name") != name]
	kept.append({"name": name, "params": {}, "value": value})
	component["properties"] = kept

def calendar_wrap(components, timezones=[]):
	return {"name": "VCALENDAR", "properties": [
		{"name": "VERSION", "params": {}, "value": "2.0"},
		{"name": "PRODID", "params": {}, "value": _PRODID},
	], "components": list(timezones) + list(components)}

# timezones_named(components, present) -> list: a VTIMEZONE for every zone the
# components' TZID parameters name that `present` (VTIMEZONE components, or a
# dict of them by TZID) does not already hold, from the zone database. An
# object that names a zone must carry its VTIMEZONE, which the editors do not
# send; a name the database does not know gets none.
def timezones_named(components, present=[]):
	held = {}
	for tz in (present.values() if type(present) == "dict" else present):
		if type(tz) == "dict":
			held[property_value(tz, "TZID")] = True
	out = []
	for name in zones(components):
		if name not in held:
			tz = mochi.ical.timezone(name)
			if tz:
				out.append(tz)
	return out

# zones(components) -> list: the zones the components' TZID parameters name,
# each once.
def zones(components):
	named = {}
	# The components and their children: an override's alarm sits two levels
	# down.
	pending = [c for c in components if type(c) == "dict"]
	while pending:
		component = pending.pop()
		for p in component.get("properties", []):
			if type(p) != "dict":
				continue
			for name in (p.get("params") or {}).get("TZID", []):
				if name:
					named[name] = True
		pending.extend([c for c in component.get("components", []) if type(c) == "dict"])
	return list(named.keys())

# decimal(value) -> bool: whether value is a non-empty ASCII decimal string.
# isdigit() also accepts other scripts' digits (Arabic-Indic, Devanagari),
# which int() rejects, so a guard built on it lets them through to an abort.
def decimal(value):
	if not value:
		return False
	for c in value.elems():
		if c not in "0123456789":
			return False
	return True

# duration_seconds(text) -> int or None: an iCalendar duration such as -PT15M,
# -P1D or PT0S, as signed seconds.
def duration_seconds(text):
	if type(text) != "string" or not text:
		return None
	sign = 1
	if text.startswith("-"):
		sign = -1
		text = text[1:]
	elif text.startswith("+"):
		text = text[1:]
	if not text.startswith("P"):
		return None
	text = text[1:]
	total = 0
	number = ""
	time = False
	for c in text.elems():
		if c in "0123456789":
			number += c
		elif c == "T":
			time = True
		elif c in "WDHMS":
			if not number:
				return None
			n = int(number)
			number = ""
			if c == "W":
				total += n * 604800
			elif c == "D":
				total += n * 86400
			elif c == "H":
				total += n * 3600
			elif c == "M":
				total += n * 60 if time else 0
			elif c == "S":
				total += n
		else:
			return None
	return sign * total

# === Calendars ===

def calendar_get(identity, id):
	if not id or type(id) != "string" or len(id) > 64:
		return None
	row = mochi.db.row("select * from calendars where identity=? and id=?", identity, id)
	if row:
		return row
	if mochi.text.valid(id, "fingerprint"):
		for row in mochi.db.rows("select * from calendars where identity=?", identity):
			if mochi.entity.fingerprint(row["id"]) == id:
				return row
	return None

def calendar_by_slug(identity, slug):
	if not slug_valid(slug):
		return None
	return mochi.db.row("select * from calendars where identity=? and slug=?", identity, slug)

# ignore: let the unique index on (identity, slug) settle a race between two
# creators of the same slug; the caller reads the slug back to learn who won.
def calendar_insert(identity, id, slug, kind, colour, url="", ignore=False, account="", collection="", readonly=False):
	now = mochi.time.now()
	mochi.db.execute("insert" + (" or ignore" if ignore else "") + " into calendars ( id, identity, slug, kind, colour, url, interval, next, created, updated, account, collection, readonly ) values ( ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ? )",
		id, identity, slug, kind, colour, url, _LINK_POLL if kind == "linked" else _POLL_BASE, now, now, account, collection, 1 if readonly else 0)
	devices_sync()

# calendars_ensure(identity): the default calendar and the birthdays calendar
# exist from the first request on, each an entity with a fixed slug.
def calendars_ensure(identity):
	calendar_ensure(identity, "default", "calendar.default", "own", _COLOUR_DEFAULT)
	calendar_ensure(identity, "birthdays", "calendar.birthdays", "birthdays", "#f472b6")

# One fixed-slug calendar, created on first use. An identity's first requests
# race here - the calendar page loads its calendars and its events together -
# and both find nothing. The unique index on (identity, slug) decides: the
# insert is ignored for the loser, which drops the entity it made. Before this
# the loser's insert failed the whole request.
def calendar_ensure(identity, slug, label, kind, colour):
	if mochi.db.exists("select id from calendars where identity=? and slug=?", identity, slug):
		return
	id = mochi.entity.create("calendar", mochi.app.label(label), "private")
	calendar_insert(identity, id, slug, kind, colour, ignore=True)
	if calendar_by_slug(identity, slug)["id"] != id:
		mochi.entity.delete(id)

# calendar_readonly(row): whether writes are refused here. A linked calendar
# is read-only when its collection is on the other server: known at the link
# from the server's privilege set, or learnt from a refused write.
def calendar_readonly(row):
	if row["kind"] == "own":
		return False
	if row["kind"] == "linked":
		return bool(row["readonly"])
	return True

# calendar_polled(row): whether the calendar is kept up to date on a schedule.
def calendar_polled(row):
	return row["kind"] == "subscription" or row["kind"] == "linked"

def calendar_public(row):
	return {
		"id": row["id"],
		"fingerprint": mochi.entity.fingerprint(row["id"]),
		"slug": row["slug"],
		"name": mochi.entity.name(row["id"]) or "",
		"colour": row["colour"],
		"kind": row["kind"],
		"url": row["url"],
		"account": row["account"],
		"collection": row["collection"],
		"readonly": calendar_readonly(row),
		"default": row["slug"] == "default",
		"version": row["version"],
		"fetched": row["fetched"],
		# Why the last sync failed, else that the server holds an object too
		# large to read (linked_large).
		"failure": calendar_failure(row) or ("too_large" if row["large"] else ""),
		"created": row["created"],
		"updated": row["updated"],
	}

# calendar_failure(row) -> string: why the calendar's last sync failed. A sync
# books "interrupted" before it runs (poll_begin), so while its lock holds the
# mark is a sync under way, not one that died, and says nothing yet: the sync
# writes its outcome when it finishes, or its lock runs out and the mark then
# stands.
def calendar_failure(row):
	if row["failure"] == "interrupted" and mochi.db.exists("select 1 from polls where calendar=? and expires>?", row["id"], mochi.time.now()):
		return ""
	return row["failure"]

def calendars_rows(identity):
	rows = mochi.db.rows("select * from calendars where identity=? order by created, id", identity)
	return [r for r in rows if r["slug"] == "default"] + [r for r in rows if r["slug"] != "default"]

# devices_sync(): tell the user's phones their calendars changed, so the Mochi
# app syncs now rather than at its next scheduled sync. Core merges a burst into
# one push; a core that predates the call leaves it to the schedule.
def devices_sync():
	if hasattr(mochi.account, "sync"):
		mochi.account.sync("calendars")

# calendar_touch(calendar, event="", deleted=0): bump the calendar's version,
# the change token DAV clients compare, and log the event's change. One row per
# event is kept, the latest.
def calendar_touch(calendar, event="", deleted=0):
	now = mochi.time.now()
	mochi.db.execute("update calendars set version=version+1, updated=? where id=?", now, calendar)
	if event:
		row = mochi.db.row("select identity from calendars where id=?", calendar)
		if row:
			mochi.db.execute("delete from changes where event=?", event)
			mochi.db.execute("insert into changes ( identity, calendar, event, deleted, created ) values ( ?, ?, ?, ?, ? )", row["identity"], calendar, event, deleted, now)
	devices_sync()

def changes_prune(identity):
	old = mochi.db.row("select max(id) as id from changes where identity=? and deleted=1 and created<?", identity, mochi.time.now() - _TOMBSTONE_RETENTION)
	if not old or not old["id"]:
		return
	mochi.db.execute("delete from changes where identity=? and deleted=1 and id<=?", identity, old["id"])
	mochi.db.execute("insert into pruned ( identity, change ) values ( ?, ? ) on conflict( identity ) do update set change=max( change, excluded.change )", identity, old["id"])

# Deleting a linked calendar unlinks it: the events go here and stay on the
# other server. It stops being linked before its events go: a create whose
# push answers while they go then finds no linked calendar here, and its copy
# stays there with the rest (linked_unclaimed). Its row goes last, so one cut
# off part way leaves a calendar to delete again, not events of none.
def calendar_delete(identity, row):
	mochi.db.execute("update calendars set kind='own' where id=? and identity=? and kind='linked'", row["id"], identity)
	events_remove(identity, row["id"])
	for link in mochi.db.rows("select hash from links where calendar=?", row["id"]):
		mochi.token.delete(link["hash"])
	mochi.db.execute("delete from links where calendar=?", row["id"])
	mochi.db.execute("delete from polls where calendar=?", row["id"])
	mochi.db.execute("delete from deletions where calendar=?", row["id"])
	if calendar_polled(row):
		for se in mochi.schedule.list():
			if se.event == "schedule_calendars_poll" and se.data.get("calendar", "") == row["id"]:
				se.cancel()
	mochi.db.execute("delete from calendars where id=? and identity=?", row["id"], identity)
	# A writer still running, a pull, an ingest or an import, writes no event
	# once the row is gone (event_write); one it wrote after the first sweep,
	# having found the row just before it went, goes now.
	events_remove(identity, row["id"])
	mochi.entity.delete(row["id"])
	devices_sync()

# === Events ===

def event_get(identity, id):
	if not id or type(id) != "string" or len(id) > 64:
		return None
	return mochi.db.row("select * from events where identity=? and id=?", identity, id)

def event_by_slug(calendar, slug):
	if not slug_valid(slug):
		return None
	return mochi.db.row("select * from events where calendar=? and slug=?", calendar, slug)

def event_public(row):
	return {
		"id": row["id"],
		"calendar": row["calendar"],
		"slug": row["slug"],
		"uid": row["uid"],
		"etag": row["etag"],
		"component": row["component"],
		"summary": row["summary"],
		"start": row["start"],
		"finish": row["finish"],
		"allday": row["allday"] == 1,
		"recurring": row["recurring"] == 1,
		"created": row["created"],
		"updated": row["updated"],
	}

# event_full(row): the event with its components, each zone in them one a
# client can load: a Windows zone name Outlook writes, unknown to browsers and
# phones, is handed over as its IANA zone, so the editors and the phone read
# the times as meant and a save writes the IANA name. A core that predates
# mochi.ical.resolve hands over the names as written.
def event_full(row):
	out = event_public(row)
	out["ics"] = row["ics"]
	tree = mochi.ical.parse(event_source(row))
	out["components"] = [c for c in tree.get("components", []) if type(c) == "dict" and c.get("name") != "VTIMEZONE"] if tree else []
	return out

# event_source(row) -> string: the event's text with each zone in it one a
# client can load (event_full), which the editors' iCalendar work reads.
def event_source(row):
	text = row["ics"]
	if hasattr(mochi.ical, "resolve"):
		text = mochi.ical.resolve(text) or text
	return text

# event_span(summary) -> (start, finish): the columns a range is prefiltered
# by, as mochi.ical.summary reads them: start the object's earliest start and
# finish its latest end, or 0 when it is open-ended, where a core that
# predates the span gives its first series' own times. An object with no
# times at all, a to-do or journal entry with no start, is (0, 0), from a
# core that takes one: an older one refuses it. An end before the start,
# which an older core gave as written, is taken as the start.
def event_span(summary):
	start = summary.get("start", 0)
	finish = summary.get("finish", 0)
	if finish != 0 and finish < start:
		finish = start
	return (start, finish)

# event_ends(ics, summary) -> int: when the object's last occurrence
# finishes, or -1 for a series with no end. summary holds the object's start,
# finish, component, whether it lasts whole days and whether it recurs, as
# mochi.ical.summary reads them; a finish of 0 is open-ended, whether or not
# the first series recurs (a later one may, or an override's range run on).
# The rule is read through the parser, so a folded line or a parameter on it
# reads as any other. A series the expansion cannot follow to its end - more
# occurrences than one expansion answers, or still going in the last year of
# the century it is followed for - counts as having none, since an end too
# early would hide its later occurrences from the range query. A floating or
# all-day series is expanded in the writer's zone and listed in the reader's,
# which can be a day apart, so its end is carried on by the most a zone moves
# it, as the range query's start is. A series whose stored text no longer
# decodes, kept from before core refused it, ends at 0: it lists nothing, and
# expanding it fails the listing. An object with no times ends at 0 too,
# having nothing to list, whatever rule a to-do with no start carries.
def event_ends(ics, summary):
	start, finish = event_span(summary)
	if not summary.get("recurring") and finish != 0:
		return max(start, finish)
	tree = mochi.ical.parse(ics)
	if tree == None:
		return 0
	moving = bool(summary.get("allday"))
	# The first entry's kind, and events whatever it is: an object may hold
	# a to-do and then the events the listing finds by this end.
	for c in tree.get("components", []):
		if type(c) != "dict" or c.get("name") not in ("VEVENT", summary.get("component")):
			continue
		# A rule follows a start: a to-do with none has no occurrences, and
		# its rule none to go on with.
		rule = "" if property_value(c, "RECURRENCE-ID") or not property_value(c, "DTSTART") else property_value(c, "RRULE").upper()
		if rule and "UNTIL=" not in rule and "COUNT=" not in rule:
			return -1
		moving = moving or zoneless(c)
	horizon = start + 100 * 366 * 86400
	instances = mochi.ical.instances(ics, start, horizon)
	if len(instances) >= _EXPANSION_MAXIMUM:
		return -1
	last = start
	for instance in instances:
		if instance["start"] >= horizon - 366 * 86400:
			return -1
		if instance["finish"] > last:
			last = instance["finish"]
	return last + _ZONE_OFFSET if moving else last

# zoneless(component) -> bool: whether the component's start names no zone,
# a date or a time neither in UTC nor with a TZID, so its moment moves with
# the zone it is read in.
def zoneless(component):
	for p in component.get("properties", []):
		if type(p) == "dict" and p.get("name") == "DTSTART":
			return not (p.get("params") or {}).get("TZID") and not p.get("value", "").endswith("Z")
	return False

# event_write(identity, calendar, slug, ics, row=None, push=True, guard=False,
# match="") -> row or string: store an object's text, reading its columns from
# it. Answers an error code when the text is not a calendar object or another
# object holds its uid, and "gone" for a new object of a calendar that no
# longer exists. In a linked calendar the write goes on to the other
# server, unless it came from there: a conflict there is answered as one
# here, with the other server's version stored in place of the write; a
# refusal as the calendar's being read-only when the server says its
# collection is, else as the object's own, a new object it refused going from
# here too (see linked_refused); a server version too large to read leaves
# the write standing, to push later; and a server that cannot be reached
# leaves the write marked to push at the next sync. A write to a linked
# calendar is marked to push
# before its push is sent, so one whose push never returns goes at the next
# sync. guard, for a version the other server holds written over row, stores
# it only while the event is still as row was read, in this calendar: one
# saved here since is left for its own push, and the answer is "changed".
# match, the version a writer's precondition named, stores it only while the
# event is still at that version, else answers "changed", as is an event gone
# or moved to another calendar since row was read, whose write here would go
# to the server of the calendar it left, and a new one whose name another
# writer took meanwhile. outcome is linked_push's.
def event_write(identity, calendar, slug, ics, row=None, push=True, guard=False, match="", outcome=None):
	if type(ics) != "string" or len(ics) > _ICS_MAXIMUM:
		return "too_large"
	summary = mochi.ical.summary(ics)
	if not summary or not summary.get("component"):
		return "invalid"
	uid = summary.get("uid", "")
	if uid and len(uid) > 255:
		return "invalid"
	other = mochi.db.row("select id from events where calendar=? and uid=? and uid!=''", calendar, uid) if uid else None
	if other and (not row or other["id"] != row["id"]):
		# A new object whose name another writer has taken since the caller
		# found it free fails the precondition the caller checked.
		return "changed" if not row and slug and event_by_slug(calendar, slug) else "duplicate"
	now = mochi.time.now()
	etag = mochi.crypto.hash.sha256(ics)
	start, finish = event_span(summary)
	ends = event_ends(ics, summary)
	# Read on a core whose summary does not span every occurrence, an object
	# those can move is marked to be read again on one that does.
	stale = 2 if movable(ics) and not span_probe() else 0
	holder = mochi.db.row("select * from calendars where id=?", calendar) if push else None
	linked = holder != None and holder["kind"] == "linked"
	if row:
		# A new version is pushed at once, whatever an earlier one's refusal
		# left it to wait for, and held, should the server answer so, from
		# its own first such answer.
		condition = " and calendar=?"
		held = [calendar]
		if guard:
			condition += " and etag=? and updated=? and dirty=?"
			held += [row["etag"], row["updated"], row["dirty"]]
		elif match:
			condition += " and etag=?"
			held += [match]
		written = mochi.db.execute("update events set uid=?, etag=?, ics=?, component=?, summary=?, start=?, finish=?, allday=?, recurring=?, ends=?, stale=?, retry=0, held=0, updated=?" + (", dirty=1" if linked else "") + " where id=?" + condition,
			uid, etag, ics, summary["component"], summary.get("summary", ""), start, finish, 1 if summary.get("allday") else 0, 1 if summary.get("recurring") else 0, ends, stale, now, row["id"], *held)
		if not written:
			return "changed"
		id = row["id"]
	else:
		id = mochi.uid()
		# Two writers can both find the name and the uid free, creating them
		# at once: the unique indexes decide, the second's insert is left
		# out, and it answers "changed" when the name is taken, the
		# precondition it checked having failed, else "duplicate". The
		# calendar is tested in the same statement: one deleted while a
		# pull, an ingest or an import still writes to it takes no event,
		# and the write answers "gone", which ends the writer's loop. One
		# that passes the test just before the calendar goes is taken by
		# calendar_delete's last sweep.
		if not mochi.db.execute("insert or ignore into events ( id, calendar, identity, slug, uid, etag, ics, component, summary, start, finish, allday, recurring, ends, stale, created, updated, dirty ) select ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? where exists ( select 1 from calendars where id=? and identity=? )",
			id, calendar, identity, slug or id, uid, etag, ics, summary["component"], summary.get("summary", ""), start, finish, 1 if summary.get("allday") else 0, 1 if summary.get("recurring") else 0, ends, stale, now, now, 1 if linked else 0, calendar, identity):
			if not mochi.db.exists("select 1 from calendars where id=? and identity=?", calendar, identity):
				return "gone"
			return "changed" if slug and event_by_slug(calendar, slug) else "duplicate"
	calendar_touch(calendar, id)
	after = event_get(identity, id)
	if not after:
		return "changed"
	reminders_schedule(after)
	if linked:
		code = linked_push(holder, after, row == None, outcome=outcome)
		if code == "conflict" or code == "readonly" or code == "refused":
			return code
		after = event_get(identity, id) or after
	return after

# event_delete(identity, row, push=True, match="") -> string: remove an object, and in
# a linked calendar remove it from the other server first. Answers "" when
# done, "conflict" when the other server holds a newer version (stored here
# in place of the deleted one), "refused", the event kept, when the server
# answers 409, whatever precondition it names, or refuses the object (see
# linked_rejected), else why the other server refused. A version the server
# holds that is this calendar's own, a push whose answer was lost having
# taken (linked_ours), is no one else's change, and the delete goes over it;
# so does one of an event whose create was sent and its answer lost, at the
# address it was sent to. match, the version a writer's precondition named,
# deletes the event only while it is still at that version, else answers
# "conflict": one saved here since the server carried out the delete is then
# left to go to the server as an object of its own.
def event_delete(identity, row, push=True, match=""):
	holder = mochi.db.row("select * from calendars where id=?", row["calendar"]) if push else None
	linked = holder != None and holder["kind"] == "linked"
	# The address on the other server this delete is carried out at, and
	# whether the server now holds nothing there.
	address = row["href"] if linked else ""
	gone = False
	if linked and row["href"]:
		result = mochi.caldav.delete(holder["account"], row["href"], row["remote"])
		if result.get("error") == "conflict":
			replaced = linked_replace(holder, row, row["ics"])
			# The server no longer holds it, and the event went with it
			# there being nothing of it to keep: the delete is done.
			if replaced == "deleted":
				return ""
			current = event_get(identity, row["id"]) if replaced == "taken" or replaced == "landed" else None
			# Still the version the delete was asked for, in this calendar at
			# this address: the event as read, or, its text taken there, that
			# text as the server holds it in its place (linked_taken), unless
			# saved here since. One moved meanwhile is its new calendar's.
			if not current or current["calendar"] != row["calendar"] or href_key(current["href"]) != href_key(row["href"]):
				return "conflict"
			if current["etag"] != row["etag"] and (replaced != "taken" or current["dirty"] != 0 or linked_fingerprint(current["ics"]) != linked_fingerprint(row["ics"])):
				return "conflict"
			if match:
				match = current["etag"]
			row = current
			result = mochi.caldav.delete(holder["account"], row["href"], row["remote"])
			if result.get("error") == "conflict":
				return "" if linked_replace(holder, row) == "deleted" else "conflict"
		if linked_forbidden(result):
			return linked_refused(holder, row, False, linked_refusal(holder))
		if result.get("error") == "status" and (result.get("status") == 409 or linked_rejected(result)):
			return "refused"
		if result.get("error"):
			return linked_failure(result)
		gone = True
	elif linked and row["dirty"] == 1 and row["pushed"]:
		# A create whose answer never came back may have taken: its copy goes
		# too, at the address the create was sent to, whatever its version.
		address = holder["collection"] + row["slug"] + ".ics"
		gone = linked_discard(holder, address, "", row["id"])
	# Deleted here only in the calendar it was read in: one moved to another
	# meanwhile is that calendar's now, as its copy on that one's server is.
	condition = " and etag=?" if match else ""
	if not mochi.db.execute("delete from events where id=? and identity=? and calendar=?" + condition, row["id"], identity, row["calendar"], *([match] if match else [])):
		current = event_get(identity, row["id"])
		if address and current and current["calendar"] == row["calendar"]:
			# Saved here since: a deletion queued at the address would take
			# the save's object, and, the server having carried the delete
			# out there, a save that names it goes as a new object. Its
			# record of pushes stays: a create's push still on its way when
			# the server answered that it held nothing there may land after,
			# and that version is the calendar's own (linked_ours), for the
			# save to go over rather than be replaced by.
			linked_named(row["calendar"], address)
			if gone and href_key(current["href"]) == href_key(address):
				mochi.db.execute("update events set href='', remote='', dirty=1, retry=0, held=0 where id=? and calendar=? and href=?", row["id"], row["calendar"], current["href"])
		# One deleted meanwhile is done; one saved or moved since is not.
		return "conflict" if match or current else ""
	# A create whose push landed after the copy was looked for above, its
	# answer naming the event while it was still here (linked_pushed) or lost
	# (linked_push), left its copy there: it goes now, the event gone here,
	# as one landing from now on goes once its push finds the event gone.
	if address and not row["href"]:
		linked_discard(holder, address, "")
	reminders_cancel(row["id"])
	mochi.db.execute("delete from fired where event=?", row["id"])
	calendar_touch(row["calendar"], row["id"], 1)
	changes_prune(identity)
	return ""

# event_restore(identity, row, target, etag) -> bool: undo a move into target
# that could not finish: the event back in its calendar as row held it, its
# text and columns, its place on that calendar's server and its reminders, and
# logged as gone from target. Only while the event is still in target as the
# move left it, at version etag: an edit made there meanwhile, which its
# writer was told had taken, is kept where it was made. etag None says the
# move's own push took the event from target, as a version conflict with an
# object no longer there does: it is written back whole. Answers whether the
# event went back.
def event_restore(identity, row, target, etag):
	now = mochi.time.now()
	if etag == None:
		if mochi.db.execute("insert or ignore into events ( id, calendar, identity, slug, uid, etag, ics, component, summary, start, finish, allday, recurring, created, updated, href, remote, dirty, ends, retry, stale, held, pushed ) values ( ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? )",
			row["id"], row["calendar"], identity, row["slug"], row["uid"], row["etag"], row["ics"], row["component"], row["summary"], row["start"], row["finish"],
			row["allday"], row["recurring"], row["created"], now, row["href"], row["remote"], row["dirty"], row["ends"], row["retry"], row["stale"], row["held"], row["pushed"]) == 0:
			return False
	elif mochi.db.execute("update events set calendar=?, slug=?, href=?, remote=?, dirty=?, retry=?, held=?, pushed=?, uid=?, etag=?, ics=?, component=?, summary=?, start=?, finish=?, allday=?, recurring=?, ends=?, stale=?, updated=? where id=? and identity=? and calendar=? and etag=?",
		row["calendar"], row["slug"], row["href"], row["remote"], row["dirty"], row["retry"], row["held"], row["pushed"], row["uid"], row["etag"], row["ics"], row["component"], row["summary"],
		row["start"], row["finish"], row["allday"], row["recurring"], row["ends"], row["stale"], now, row["id"], identity, target["id"], etag) == 0:
		return False
	calendar_touch(target["id"], row["id"], 1)
	calendar_touch(row["calendar"], row["id"])
	reminders_schedule(event_get(identity, row["id"]))
	return True

# events_remove(identity, calendar, ids=None): remove a calendar's events in
# bulk, every one or those named, as event_delete does one at a time: their
# reminders cancelled and a deletion logged for each, then the calendar touched
# and the log pruned once. Nothing is sent to a linked calendar's server.
def events_remove(identity, calendar, ids=None):
	if ids == None:
		chunks = [None]
	else:
		chunks = [ids[i:i + _REMOVE_BATCH] for i in range(0, len(ids), _REMOVE_BATCH)]
	if not chunks:
		return
	now = mochi.time.now()
	for chunk in chunks:
		where = "identity=? and calendar=?"
		args = [identity, calendar]
		if chunk != None:
			where += " and id in (" + ", ".join(["?"] * len(chunk)) + ")"
			args += chunk
		chosen = "select id from events where " + where
		# A job is cancelled only while it is still its row's reminder
		# (reminder_cancel); one a writer adds meanwhile for an event that
		# goes here fires on nothing.
		for row in mochi.db.rows("select event, instance, due, schedule from reminders where schedule>0 and event in (" + chosen + ")", *args):
			reminder_cancel(row["event"], row)
		mochi.db.execute("delete from reminders where event in (" + chosen + ")", *args)
		mochi.db.execute("delete from fired where event in (" + chosen + ")", *args)
		mochi.db.execute("delete from changes where event in (" + chosen + ")", *args)
		mochi.db.execute("insert into changes ( identity, calendar, event, deleted, created ) select identity, calendar, id, 1, ? from events where " + where, now, *args)
		mochi.db.execute("delete from events where " + where, *args)
	calendar_touch(calendar)
	changes_prune(identity)

# events_forget(identity, calendar, id): what an event deleted from the events
# table leaves: its reminders, cancelled while still the event's (see
# events_remove), the alarms of it that have reminded, and its changes, in
# their place one marking it deleted for the clients that sync.
def events_forget(identity, calendar, id):
	for reminder in mochi.db.rows("select event, instance, due, schedule from reminders where schedule>0 and event=?", id):
		reminder_cancel(id, reminder)
	mochi.db.execute("delete from reminders where event=?", id)
	mochi.db.execute("delete from fired where event=?", id)
	mochi.db.execute("delete from changes where event=?", id)
	mochi.db.execute("insert into changes ( identity, calendar, event, deleted, created ) values ( ?, ?, ?, 1, ? )", identity, calendar, id, mochi.time.now())

# component_clean(component, depth) -> dict or None: a client's component tree
# in stored form. Names are the format's tokens; every value a string; only
# VEVENT at the top and VALARM beneath it.
def component_clean(component, depth=0):
	if type(component) != "dict":
		return None
	name = component.get("name")
	if not property_name_valid(name):
		return None
	if depth == 0 and name != "VEVENT":
		return None
	if depth == 1 and name != "VALARM":
		return None
	if depth > 1:
		return None
	properties = component.get("properties", [])
	if properties == None:
		properties = []
	if not islist(properties) or len(properties) > _PROPERTIES_MAXIMUM:
		return None
	clean = []
	for p in properties:
		if type(p) != "dict":
			return None
		pname = p.get("name")
		if not property_name_valid(pname):
			return None
		value = p.get("value", "")
		if type(value) != "string" or len(value) > _VALUE_MAXIMUM:
			return None
		params = p.get("params", {})
		if params == None:
			params = {}
		if type(params) != "dict":
			return None
		kept = {}
		for key in sorted(params.keys()):
			if not property_name_valid(key):
				return None
			values = params[key]
			if type(values) == "string":
				values = [values]
			if not islist(values):
				return None
			out = []
			for v in values:
				if type(v) != "string" or len(v) > _PARAMETER_MAXIMUM:
					return None
				out.append(v)
			kept[key] = out
		clean.append({"name": pname, "params": kept, "value": value})
	children = component.get("components", [])
	if children == None:
		children = []
	if not islist(children) or len(children) > _COMPONENTS_MAXIMUM:
		return None
	sub = []
	for child in children:
		c = component_clean(child, depth + 1)
		if c == None:
			return None
		sub.append(c)
	return {"name": name, "properties": clean, "components": sub}

# event_text(components, uid) -> string or None: the iCalendar text for a set
# of VEVENTs sharing one uid, as the web editor submits them: the master and
# its overrides. The server owns UID and DTSTAMP.
def event_text(components, uid):
	if not islist(components) or not components or len(components) > _COMPONENTS_MAXIMUM:
		return None
	clean = []
	stamp = mochi.time.local(mochi.time.now(), "ical")
	for c in components:
		component = component_clean(c)
		if component == None or not property_value(component, "DTSTART"):
			return None
		property_set(component, "UID", uid)
		property_set(component, "DTSTAMP", stamp)
		clean.append(component)
	text = mochi.ical.format(calendar_wrap(clean, timezones_named(clean)))
	if not text or len(text) > _ICS_MAXIMUM:
		return None
	return text

# === Reminders ===
# Each VALARM schedules a notification per occurrence, at the time its TRIGGER
# names: relative to the occurrence's start or end, or fixed. A changed or
# deleted event cancels its own.

# One row per reminder of an occurrence, keyed by when it falls due, so a
# changed event can cancel every one of its own, with the zone it was
# scheduled in.
def reminders_create():
	mochi.db.execute("create table if not exists reminders ( event text not null, instance integer not null, due integer not null, schedule integer not null default 0, zone text not null default '', primary key ( event, instance, due ) )")

# reminders_cancel(event): the event's reminders and their jobs go. Requests
# run their statements one by one beside each other's, and the scheduler gives
# a job's id out again once the job is gone, so a row read here may since have
# been taken by another writer, or written again naming a new job of the same
# id. Each row is taken by deleting it, key and job both, and only the writer
# that takes it cancels the job, and only while the job is still that
# reminder's: a row another writer adds meanwhile keeps the job it names.
def reminders_cancel(event):
	for row in mochi.db.rows("select instance, due, schedule from reminders where event=?", event):
		if mochi.db.execute("delete from reminders where event=? and instance=? and due=? and schedule=?", event, row["instance"], row["due"], row["schedule"]) > 0:
			reminder_cancel(event, row)

# reminder_cancel(event, reminder): cancel the job a reminder row names, when
# it is still that reminder's: a row can outlive its job, which has fired or
# been retried, and the job's id then be another reminder's.
def reminder_cancel(event, reminder):
	if reminder["schedule"] <= 0:
		return
	job = mochi.schedule.get(reminder["schedule"])
	if not job or job.event != "schedule_reminder" or job.due != reminder["due"]:
		return
	if job.data.get("event") != event or int(job.data.get("instance", 0)) != reminder["instance"]:
		return
	job.cancel()

# event_alarms(tree) -> list: the event's alarms, each {"related": "start" or
# "end", "offset": seconds} for a trigger relative to an occurrence, or {"at":
# seconds} for one at a fixed time. Read from the master, the component with no
# RECURRENCE-ID; overrides carry its alarms in practice.
def event_alarms(tree):
	events = [c for c in tree.get("components", []) if type(c) == "dict" and c.get("name") == "VEVENT"]
	masters = [c for c in events if not property_value(c, "RECURRENCE-ID")]
	source = masters[0] if masters else (events[0] if events else None)
	alarms = []
	if not source:
		return alarms
	for alarm in source.get("components", []):
		if type(alarm) != "dict" or alarm.get("name") != "VALARM":
			continue
		trigger = None
		for p in alarm.get("properties", []):
			if type(p) == "dict" and p.get("name") == "TRIGGER":
				trigger = p
				break
		if not trigger:
			continue
		params = trigger.get("params") or {}
		value = trigger.get("value", "")
		seconds = None
		if "DATE-TIME" not in [v.upper() for v in params.get("VALUE", [])]:
			seconds = duration_seconds(value)
		if seconds != None:
			related = "end" if "END" in [v.upper() for v in params.get("RELATED", [])] else "start"
			entry = {"related": related, "offset": seconds}
		else:
			at = mochi.time.parse(value, "ical")
			if at == None:
				continue
			entry = {"at": at}
		if entry not in alarms:
			alarms.append(entry)
	return alarms

# alarm_due(alarm, occurrence) -> int: when the alarm falls due for the
# occurrence: as core reads it, its days by the clock, so one day before 09:00
# is 09:00 the day before across a change of the clocks; from a core that
# predates that, its offset in seconds from the start or end.
def alarm_due(alarm, occurrence):
	if "due" in alarm:
		return alarm["due"]
	return alarm_offset(alarm, occurrence)

# alarm_offset(alarm, occurrence) -> int: when the alarm falls due for the
# occurrence as a core that predates the alarm's own due reads it: its offset
# in seconds from the start or end, each day 86,400 of them. A reminder
# scheduled then is keyed by it, and is the same reminder as the one core's
# due names now (reminder_add).
def alarm_offset(alarm, occurrence):
	if "at" in alarm:
		return alarm["at"]
	if alarm["related"] == "end":
		return occurrence["finish"] + alarm["offset"]
	return occurrence["start"] + alarm["offset"]

# reminder_alarm(occurrence, fired) -> dict or None: the alarm of the
# occurrence whose reminder fired at fired, by its due or, for one an older
# core keyed by its offset, by that offset (alarm_offset); None when the
# occurrence has no such alarm.
def reminder_alarm(occurrence, fired):
	alarms = occurrence.get("alarms") or []
	for alarm in alarms:
		if alarm_due(alarm, occurrence) == fired:
			return alarm
	for alarm in alarms:
		if alarm_offset(alarm, occurrence) == fired:
			return alarm
	return None

# fired_key(occurrence, alarm, due, zone) -> (int, int, int): what an alarm
# of an occurrence that has reminded is recorded by (schedule_reminder). A
# timed occurrence's is its start and the moment the alarm fell due by the
# clock, marked 0. A floating or all-day occurrence's moments move with the
# zone it is read in, so its is their readings on the clock of zone, the zone
# it was read in (clock_reading), marked 1: its start's, and the alarm's,
# worked out from the reading it is relative to, or a fixed alarm's own
# moment. The occurrence read in another zone is then the same one. An
# occurrence from a core that names no zone is taken for a timed one.
def fired_key(occurrence, alarm, due, zone):
	floating = occurrence.get("allday") or ("zone" in occurrence and not (occurrence.get("zone") or {}).get("start", ""))
	if alarm == None or not floating:
		return (occurrence["start"], due, 0)
	start = clock_reading(occurrence["start"], zone)
	if "at" in alarm:
		return (start, alarm["at"], 1)
	if alarm["related"] == "end":
		return (start, clock_reading(occurrence["finish"], zone) + alarm["offset"], 1)
	return (start, start + alarm["offset"], 1)

# clock_reading(moment, zone) -> int: the reading of the clock of zone at
# moment, as the moment that reading names in UTC.
def clock_reading(moment, zone):
	return mochi.time.parse(mochi.time.local(moment, "rfc3339", timezone=zone)[:19] + "Z", "rfc3339")

# reminder_zone() -> string: the zone the user's clocks read in, as core
# resolves it for the user: the timezone preference unless it is empty or
# "auto", else the zone the user's device last reported, else UTC. Reminders
# are expanded in it by name and remember it, so a change is seen.
def reminder_zone():
	zone = mochi.user.preference.get("timezone") or ""
	if zone == "" or zone == "auto":
		zone = mochi.user.preference.get("last_timezone") or ""
	return zone or "UTC"

# reminder_add(row, occurrence, due, state, fixed=False, offset=None,
# alarm=None) -> bool: schedule one reminder unless it is past, already
# scheduled or has already reminded; whether it is still to come. state holds
# now, the zone, whether the event is a series and how many reminders it
# holds within the window; once a series holds its share, a reminder still to
# come waits for one that fires to make room. A one-off object's are bounded
# where they are read (reminders_add), as are a fixed-time alarm's, which a
# series' next occurrences would always fill. offset is when the alarm fell
# due as an older core read it (alarm_offset): a reminder scheduled then is
# this one, whatever moment its key names. alarm is the occurrence's alarm,
# by which one that has reminded is known in whatever zone a floating or
# all-day occurrence was read (fired_key). Two writers can both find a
# reminder missing: the second's row is left out, and it schedules nothing.
def reminder_add(row, occurrence, due, state, fixed=False, offset=None, alarm=None):
	# A reminder due now has fired or is firing: the top-up a fired one runs
	# would otherwise schedule it again, over and over within its second.
	if due <= state["now"]:
		return False
	if not fixed and state["series"] and state["held"] >= _REMINDER_PENDING:
		return True
	if mochi.db.exists("select 1 from reminders where event=? and instance=? and ( due=? or due=? )", row["id"], occurrence["start"], due, due if offset == None else offset):
		return True
	# Nor is one that has reminded, though an older core keyed it by its
	# offset, which falls before its due across a change of the clocks, or a
	# floating or all-day occurrence was read in another zone: its row is
	# gone, and the user reminded (schedule_reminder).
	key = fired_key(occurrence, alarm, due, state["zone"])
	if key[2]:
		reminded = mochi.db.exists("select 1 from fired where event=? and instance=? and due=? and floating=1", row["id"], key[0], key[1])
	else:
		reminded = mochi.db.exists("select 1 from fired where event=? and instance=? and floating=0 and ( due=? or due=? )", row["id"], occurrence["start"], due, due if offset == None else offset)
	if reminded:
		return False
	# The row before its job, which the scheduler can run at once: the job
	# then finds its row to take. A row taken before it names its job, by a
	# reminder that fired or a writer that cancelled it, leaves the job to go.
	if mochi.db.execute("insert or ignore into reminders ( event, instance, due, schedule, zone ) values ( ?, ?, ?, 0, ? )", row["id"], occurrence["start"], due, state["zone"]) == 0:
		return True
	scheduled = mochi.schedule.at("schedule_reminder", {"event": row["id"], "instance": occurrence["start"], "zone": state["zone"]}, due)
	if scheduled and mochi.db.execute("update reminders set schedule=? where event=? and instance=? and due=? and schedule=0", scheduled.id, row["id"], occurrence["start"], due) == 0:
		scheduled.cancel()
		return True
	if due <= state["now"] + _REMINDER_WINDOW:
		state["held"] += 1
	return True

# recurs(tree) -> bool: whether any event in the parsed object repeats, by a
# rule or by extra dates. The object's recurring column is its first entry's
# alone, and a CalDAV client may put a to-do or several series in one object.
def recurs(tree):
	for component in tree.get("components", []):
		if type(component) == "dict" and component.get("name") == "VEVENT" and (property_value(component, "RRULE") or property_value(component, "RDATE")):
			return True
	return False

# alarmed(tree) -> bool: whether any event in the parsed object, its series
# or a changed occurrence, carries an alarm. The parser reads a component's
# name whatever its case and however its line is folded.
def alarmed(tree):
	for component in tree.get("components", []):
		if type(component) != "dict" or component.get("name") != "VEVENT":
			continue
		for child in component.get("components", []):
			if type(child) == "dict" and child.get("name") == "VALARM":
				return True
	return False

# reminders_text(ics, tree) -> string or None: the object's text with no
# component carrying more than _REMINDER_ALARMS alarms, its first, for the
# reminders to be read from; None when it cannot be written so. tree is the
# text parsed, which this may change.
def reminders_text(ics, tree):
	trimmed = False
	for component in tree.get("components", []):
		if type(component) != "dict" or not islist(component.get("components")):
			continue
		kept = []
		alarms = 0
		for child in component["components"]:
			if type(child) == "dict" and child.get("name") == "VALARM":
				alarms += 1
				if alarms > _REMINDER_ALARMS:
					trimmed = True
					continue
			kept.append(child)
		component["components"] = kept
	return mochi.ical.format(tree) if trimmed else ics

# reminders_add(row, after): schedule the event's reminders still to come for
# its occurrences from after to the end of the window, each occurrence by its
# own alarms: an override's for the occurrence it changes, which replaces it
# whole, so one with none reminds of nothing, and the event's for the rest. A
# one-off event's are scheduled however far away it is. A series with none
# left in the window keeps its next occurrence's scheduled, however far away,
# so each reminder that fires schedules the next. An alarm at a fixed time
# goes with the occurrence it comes before, when that occurrence has it.
# Scheduling what is already scheduled does nothing. A series holds its next
# few reminders and no more, counted alarm by occurrence, and its few earliest
# fixed ones; an object that does not recur its earliest _REMINDER_SINGLE, of
# the alarms read, which every reminder of an ordinary event is, and each one
# that fires makes room for the next (schedule_reminder): an event repeating
# every minute, one carrying thousands of alarms, or an object holding
# thousands of events cannot fill the scheduler, which holds whatever it is
# given. The series is expanded a day ahead first, then a week, then the
# window, so a dense one is read no further than its next few reminders.
# A subscription's alarms are its publisher's, who would otherwise decide
# when, how often and with what title the subscriber is notified, so they are
# never scheduled; a linked calendar is the user's own. Whether the event has
# an alarm is read from its parsed text, as another server may write it in
# any case, whatever kind the object's first entry is: only its events'
# alarms remind. Text that no longer decodes schedules nothing, nor does an
# alarm of an occurrence that has already reminded (reminder_add), nor an
# event whose calendar has gone.
def reminders_add(row, after):
	holder = mochi.db.row("select kind from calendars where id=?", row["calendar"])
	if not holder or holder["kind"] == "subscription":
		return
	tree = mochi.ical.parse(row["ics"])
	if not tree or not alarmed(tree):
		return
	text = reminders_text(row["ics"], tree)
	if not text:
		return
	now = mochi.time.now()
	held = mochi.db.row("select count(*) as count from reminders where event=? and due<=?", row["id"], now + _REMINDER_WINDOW)
	series = row["recurring"] == 1 or recurs(tree)
	state = {"now": now, "zone": reminder_zone(), "held": held["count"] if held else 0, "series": series}
	zone = state["zone"]
	if not series:
		coming = []
		for occurrence in mochi.ical.instances(text, alarms=True, timezone=zone):
			for alarm in occurrence["alarms"]:
				due = alarm_due(alarm, occurrence)
				if due > now:
					coming.append((due, occurrence, alarm))
		count = mochi.db.row("select count(*) as count from reminders where event=?", row["id"])
		count = count["count"] if count else 0
		for due, occurrence, alarm in sorted(coming, key=lambda c: c[0]):
			if count >= _REMINDER_SINGLE:
				break
			offset = alarm_offset(alarm, occurrence)
			if mochi.db.exists("select 1 from reminders where event=? and instance=? and ( due=? or due=? )", row["id"], occurrence["start"], due, offset):
				continue
			if reminder_add(row, occurrence, due, state, "at" in alarm, offset, alarm):
				count += 1
		return
	pending = False
	relative = False
	listed = False
	fixed = []
	edge = after
	for reach in (86400, 7 * 86400, _REMINDER_WINDOW):
		limit = min(after + reach, now + _REMINDER_WINDOW)
		if limit <= edge:
			continue
		for occurrence in mochi.ical.instances(text, edge, limit, alarms=True, timezone=zone):
			listed = True
			for alarm in occurrence["alarms"]:
				if "at" in alarm:
					if alarm["at"] not in fixed:
						fixed.append(alarm["at"])
					continue
				relative = True
				if reminder_add(row, occurrence, alarm_due(alarm, occurrence), state, False, alarm_offset(alarm, occurrence), alarm):
					pending = True
			if state["held"] >= _REMINDER_PENDING:
				break
		edge = limit
		if state["held"] >= _REMINDER_PENDING:
			break
	if not pending and (relative or not listed):
		beyond = max(after, now + _REMINDER_WINDOW)
		found = False
		edge = beyond
		for reach in (7 * 86400, _REMINDER_REACH):
			for occurrence in mochi.ical.instances(text, edge, beyond + reach, alarms=True, timezone=zone):
				for alarm in occurrence["alarms"]:
					if "at" in alarm:
						if alarm["at"] not in fixed:
							fixed.append(alarm["at"])
					elif reminder_add(row, occurrence, alarm_due(alarm, occurrence), state, False, alarm_offset(alarm, occurrence), alarm):
						found = True
				if found:
					break
			if found:
				break
			edge = beyond + reach
	for at in sorted([at for at in fixed if at >= now])[:_REMINDER_PENDING]:
		for reach in (86400, _REMINDER_REACH):
			occurrences = mochi.ical.instances(text, at, at + reach, alarms=True, timezone=zone)
			if occurrences:
				if {"at": at} in occurrences[0]["alarms"]:
					reminder_add(row, occurrences[0], at, state, True, None, {"at": at})
				break

def reminders_schedule(row):
	if not row:
		return
	reminders_cancel(row["id"])
	reminders_add(row, mochi.time.now())

def schedule_reminder(e):
	if e.source != "schedule":
		return
	data = e.data
	row = event_get(e.user.identity.id, data.get("event", "")) if e.user else None
	# The job's data comes back as JSON numbers, so the start is a float.
	instance = int(data.get("instance", 0))
	mochi.db.execute("delete from reminders where event=? and instance=? and due=?", data.get("event", ""), instance, e.due)
	if not row:
		return
	# A subscription's alarms are never scheduled (reminders_add): a job
	# left from before that, or by a reminder that has since gone, notifies
	# of nothing, nor does one of an event whose calendar has gone.
	holder = mochi.db.row("select kind from calendars where id=?", row["calendar"])
	if not holder or holder["kind"] == "subscription":
		return
	# The occurrence must still exist, read in the user's zone now: the event
	# may have moved since, which cancelled this reminder and scheduled its
	# own, or the zone have changed, moving an all-day or floating occurrence
	# to another moment, so the event's reminders are scheduled again in it.
	zone = reminder_zone()
	found = None
	for occurrence in mochi.ical.instances(row["ics"], instance, instance + 1, alarms=True, timezone=zone):
		if occurrence["start"] == instance:
			found = occurrence
	if not found:
		if data.get("zone") != zone:
			reminders_schedule(row)
		return
	# An alarm of an occurrence reminds once, recorded by when it falls due by
	# the clock: a job for one that has reminded already notifies of nothing.
	# One an older core keyed by its offset fires at the offset, before that
	# due across a change of the clocks, and an edit or a top-up in between
	# would schedule it again at the due; the notifications service takes a
	# key it has seen for a retry only while no other reminder of the event
	# has been sent since. A floating or all-day occurrence's is recorded by
	# its readings on the clock, so the occurrence read in another zone, as
	# the user's next zone reschedules it, is this one (fired_key). Each
	# record is kept a while past its due.
	alarm = reminder_alarm(found, e.due)
	due = alarm_due(alarm, found) if alarm else e.due
	key = fired_key(found, alarm, due, zone)
	if not mochi.db.execute("insert or ignore into fired ( event, instance, due, floating ) values ( ?, ?, ?, ? )", row["id"], key[0], key[1], key[2]):
		return
	mochi.db.execute("delete from fired where due<?", mochi.time.now() - _FIRED_RETENTION)
	# The occurrence's own title: a changed occurrence's, or that of the event
	# it belongs to in an object holding more than one.
	title = found.get("summary") or row["summary"] or mochi.app.label("notifications.reminder.untitled")
	# The time as the calendar shows it: in the event's own zone when the user
	# shows events in their zones, else in the user's.
	zone = ""
	if preferences_load(e.user)["zones"]:
		zone = found.get("zone", {}).get("start", "")
	body = reminder_body(found, zone)
	# The day the occurrence is on, opened at the event itself, the occurrence
	# named by its place in the series as the clients key it: a moved one by
	# the start of the occurrence it replaces.
	url = "/calendars/?view=day&date=" + mochi.time.local(instance, "date", timezone=zone) + "&event=" + row["id"] + "&occurrence=" + str(found.get("occurrence", instance))
	# Keyed by when this reminder falls due by the clock: the notifications
	# service takes a key it has seen for a retry, so the occurrence's other
	# reminders need keys of their own.
	mochi.service.call("notifications", "send", "reminder", row["id"], title, body, url,
		mochi.app.label("notifications.topic.reminder"), event=row["id"] + ":" + str(instance) + ":" + str(due))
	# A series schedules its next reminders as each one fires, as does an
	# object of more events than it holds reminders for at once: not this
	# one again, which has reminded (reminder_add).
	reminders_topup(row)

# reminder_body(occurrence, zone) -> string: when the occurrence starts, as the
# user reads it in zone: the time if it is today, tomorrow and the time, or its
# date and the time; an all-day event's day alone.
def reminder_body(occurrence, zone):
	now = mochi.time.now()
	today = mochi.time.local(now, "date", timezone=zone)
	# The next day by the calendar, not twenty-four hours on: a day can have 23
	# or 25 hours.
	tomorrow = mochi.time.local(mochi.time.parse(today.replace("-", ""), "ical") + 86400, "date", timezone="UTC")
	if occurrence.get("allday"):
		day = occurrence.get("date") or mochi.time.local(occurrence["start"], "date")
		if day == today:
			return mochi.app.label("notifications.reminder.allday.today")
		if day == tomorrow:
			return mochi.app.label("notifications.reminder.allday.tomorrow")
		return mochi.app.label("notifications.reminder.allday.later", date=mochi.time.local(occurrence["start"], "day"))
	day = mochi.time.local(occurrence["start"], "date", timezone=zone)
	time = mochi.time.local(occurrence["start"], "clock", timezone=zone)
	if day == today:
		return mochi.app.label("notifications.reminder.body", time=time)
	if day == tomorrow:
		return mochi.app.label("notifications.reminder.tomorrow", time=time)
	return mochi.app.label("notifications.reminder.later", date=mochi.time.local(occurrence["start"], "day", timezone=zone), time=time)

def reminders_topup(row):
	latest = mochi.db.row("select max(instance) as instance from reminders where event=?", row["id"])
	reminders_add(row, latest["instance"] if latest and latest["instance"] else mochi.time.now())

# event_floating(row) -> bool: whether the event's moments move with the zone
# it is read in: it lasts whole days, or a start names no zone of its own.
def event_floating(row):
	if row["allday"] == 1:
		return True
	tree = mochi.ical.parse(row["ics"]) or {}
	for c in tree.get("components", []):
		if type(c) == "dict" and c.get("name") == "VEVENT" and zoneless(c):
			return True
	return False

# reminders_ensure(identity): a few events per request whose reminders were
# scheduled in a zone other than the user's now - travel, another device, a
# changed preference - are scheduled again in it when their moments move with
# the zone, and take its name otherwise; then recurring events whose scheduled
# reminders run out within half the window, and that hold fewer than their
# share, get more: an object whose first entry does not recur is open-ended
# when another part of it does.
def reminders_ensure(identity):
	now = mochi.time.now()
	zone = reminder_zone()
	count = 0
	for row in mochi.db.rows("select e.* from events e where e.identity=? and exists ( select 1 from reminders r where r.event=e.id and r.zone!=? ) limit ?", identity, zone, _REMINDER_TOPUP):
		if event_floating(row):
			reminders_schedule(row)
		else:
			mochi.db.execute("update reminders set zone=? where event=?", zone, row["id"])
		count += 1
	for row in mochi.db.rows("select e.* from events e where e.identity=? and ( e.recurring=1 or e.finish=0 ) and exists ( select 1 from reminders r where r.event=e.id ) and ( select max(instance) from reminders r where r.event=e.id ) < ? and ( select count(*) from reminders r where r.event=e.id and r.due<=? ) < ? limit ?", identity, now + _REMINDER_WINDOW / 2, now + _REMINDER_WINDOW, _REMINDER_PENDING, _REMINDER_TOPUP):
		reminders_topup(row)
		count += 1
	return count

# === Birthdays ===

# The people service refuses the call without contacts/read, and that refusal
# would fail the whole listing every view asks for, so a server that has not
# granted it gets an empty birthdays calendar rather than no calendar at all.
# birthdays_contacts(identity, contacts=None) -> list: the identity's contacts
# with a birthday, from the people app; given contacts, a list of contact ids,
# those alone, which the people app then reads alone.
def birthdays_contacts(identity, contacts=None):
	if not identity or not mochi.service.exists("contacts"):
		return []
	if not mochi.permission.check("contacts/read"):
		return []
	if contacts != None:
		return mochi.service.call("contacts", "contacts/birthdays", identity, contacts=list(contacts)) or []
	return mochi.service.call("contacts", "contacts/birthdays", identity) or []

# birthdays_version(identity) -> string: the birthdays calendar's change tag,
# "" for none. The events follow the contacts, today's date in the user's zone
# and how this app writes a birthday, so the tag hashes the address books'
# change tokens, that date, and a sample birthday written as the events are:
# the sample moves with the user's language and with any change to the object
# this app writes. The user's zone reaches the events only through the date.
# A people app that predates books/versions declares no books service, and
# a call to a function it lacks would fail the listing, so it gets no tag.
def birthdays_version(identity):
	if not identity or not mochi.service.exists("books"):
		return ""
	if not mochi.permission.check("contacts/read"):
		return ""
	versions = mochi.service.call("books", "books/versions", identity)
	if type(versions) != "list":
		return ""
	sample = (birthday_object({"id": "", "name": "", "year": 0, "month": 1, "day": 1}) or {}).get("ics", "")
	return mochi.crypto.hash.sha256(json.encode([versions, birthday_today(), sample]))

# date_text(year, month, day) -> string: the iCalendar DATE form, padded by
# hand because Starlark's % formatting takes no width.
def date_text(year, month, day):
	return ("0000" + str(year))[-4:] + ("00" + str(month))[-2:] + ("00" + str(day))[-2:]

def birthday_date(year, month, day):
	if month == 2 and day == 29:
		stamp = mochi.time.parse(date_text(year, 2, 28), "ical")
		leap = mochi.time.parse(date_text(year, 2, 29), "ical")
		return leap if leap else stamp
	return mochi.time.parse(date_text(year, month, day), "ical")

# birthday_today(timezone="") -> string: today's date in the zone, the user's
# own when none is named, the first day a birthday is shown on: one already
# past is not.
def birthday_today(timezone=""):
	return mochi.time.local(mochi.time.now(), "date", timezone=timezone)

# birthday_next(contact, today) -> int | None: the contact's first birthday on
# or after today and not before the year they were born, as midnight UTC of
# its date.
def birthday_next(contact, today):
	year = max(int(today[:4]), contact["year"])
	for candidate in range(year, year + 2):
		day = birthday_date(candidate, contact["month"], contact["day"])
		if day != None and mochi.time.local(day, "date", timezone="UTC") >= today:
			return day
	return None

# birthdays_instances(identity, start, finish, colour, calendar, timezone="")
# -> list: one all-day occurrence per contact per year in the range, from the
# year the contact was born and from today. A birthday is a date rather than a
# moment, so its date is read as written, not moved into the zone the range is
# drawn in: the one named, else the user's own.
def birthdays_instances(identity, start, finish, colour, calendar, timezone=""):
	out = []
	today = birthday_today(timezone)
	# A birthday is a date, so it is in the range when its date is one of the
	# days the range covers in that zone; the instants would take in a day
	# either side of it.
	since = mochi.time.local(start, "date", timezone=timezone)
	until = mochi.time.local(finish - 1, "date", timezone=timezone)
	first = int(since[:4]) - 1
	last = int(until[:4]) + 1
	for contact in birthdays_contacts(identity):
		for year in range(max(first, contact["year"]), last + 1):
			day = birthday_date(year, contact["month"], contact["day"])
			if day == None:
				continue
			date = mochi.time.local(day, "date", timezone="UTC")
			if date < since or date > until or date < today:
				continue
			out.append({
				"event": "birthday-" + contact["id"],
				"calendar": calendar,
				"uid": "birthday-" + contact["id"],
				"summary": mochi.app.label("birthday.summary", name=contact["name"]),
				"location": "", "description": "", "status": "",
				"start": day, "finish": day + 86400, "allday": True, "date": date,
				"recurring": True, "exception": False, "colour": colour, "readonly": True,
			})
	return out

# birthday_object(contact) -> dict or None: the contact's birthday as a
# yearly event for CalDAV and the calendar's address, starting at its next
# occurrence so a client shows none already past. The start therefore moves on
# the day after each birthday, and the object's etag with it. A 29 February
# birthday falls on the last day of February, the 28th in a year without a
# 29th, as the listing shows it: a yearly rule from a 29 February alone would
# skip those years. None when the writer refuses the object.
def birthday_object(contact):
	today = birthday_today().replace("-", "")
	year = max(int(today[:4]), contact["year"])
	leap = contact["month"] == 2 and contact["day"] == 29
	rule = "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=-1" if leap else "FREQ=YEARLY"
	start = date_text(year, contact["month"], contact["day"])
	for candidate in range(year, year + 9):
		text = date_text(candidate, contact["month"], contact["day"])
		if leap and mochi.time.parse(text, "ical") == None:
			text = date_text(candidate, 2, 28)
		if mochi.time.parse(text, "ical") != None and text >= today:
			start = text
			break
	uid = "birthday-" + contact["id"] + "@mochi"
	name = mochi.app.label("birthday.summary", name=contact["name"])
	component = {"name": "VEVENT", "properties": [
		{"name": "UID", "params": {}, "value": uid},
		{"name": "DTSTAMP", "params": {}, "value": "19700101T000000Z"},
		{"name": "DTSTART", "params": {"VALUE": ["DATE"]}, "value": start},
		{"name": "SUMMARY", "params": {}, "value": name},
		{"name": "RRULE", "params": {}, "value": rule},
		{"name": "TRANSP", "params": {}, "value": "TRANSPARENT"},
	], "components": []}
	ics = mochi.ical.format(calendar_wrap([component]))
	if ics == None:
		return None
	return {"name": contact["id"], "etag": mochi.crypto.hash.sha256(ics), "updated": 0, "ics": ics}

# === Subscriptions ===

# ics_groups(tree, fixed=False) -> (list, dict): the objects of a parsed
# iCalendar text as (uid, components) pairs in the order they first appear,
# grouped by uid so a recurring event and its changed occurrences stay one
# object, and the text's VTIMEZONEs by TZID. An object is written only with exactly one UID and one
# DTSTAMP, so each component is given them. A component with no uid is keyed
# by a hash of itself, its stamps left out, and given that hash as its uid:
# the same component read again gives the same hash, however the feed has
# stamped it since, so it is found again rather than written twice; one with
# several keeps its first. With fixed, for a subscription's objects, every
# DTSTAMP is the same fixed moment, never the time of the fetch: an unchanged
# object is found by the hash of its text, so a stamp that moved, or a feed
# that stamps every answer anew, would write every event again on every poll.
# Without it, for an import, written once and found again by its uid, a
# component keeps its own DTSTAMP, the object's revision time, and one with
# none is given its LAST-MODIFIED, else its CREATED, else the fixed moment.
def ics_groups(tree, fixed=False):
	timezones = {}
	for c in tree.get("components", []):
		if type(c) == "dict" and c.get("name") == "VTIMEZONE":
			timezones[property_value(c, "TZID")] = c
	groups = {}
	order = []
	for c in tree.get("components", []):
		if type(c) != "dict" or c.get("name") not in ("VEVENT", "VTODO", "VJOURNAL"):
			continue
		uid = property_value(c, "UID")
		if not uid:
			steady = dict(c, properties=[p for p in c.get("properties", []) if type(p) != "dict" or p.get("name") not in ("DTSTAMP", "LAST-MODIFIED")])
			uid = mochi.crypto.hash.sha256(json.encode(steady))[:32]
		property_set(c, "UID", uid)
		property_set(c, "DTSTAMP", "19700101T000000Z" if fixed else stamp_given(c))
		if uid not in groups:
			groups[uid] = []
			order.append(uid)
		groups[uid].append(c)
	return [(uid, groups[uid]) for uid in order], timezones

# stamp_given(component) -> string: the DTSTAMP an imported component keeps:
# its own, else its LAST-MODIFIED, else its CREATED, the first of each that is
# a date-time in UTC form, as the three are written; else the fixed moment.
def stamp_given(component):
	for name in ("DTSTAMP", "LAST-MODIFIED", "CREATED"):
		value = property_value(component, name).strip()
		if len(value) == 16 and value[8] == "T" and value[15] == "Z" and decimal(value[:8]) and decimal(value[9:15]):
			return value
	return "19700101T000000Z"

# group_text(components, timezones) -> string: one object's text. It carries
# the zones it names, the source's own where it has them: a source's full set
# in every object multiplies its storage.
def group_text(components, timezones):
	named = [timezones[name] for name in zones(components) if name in timezones]
	return mochi.ical.format(calendar_wrap(components, named + timezones_named(components, named)))

# subscription_ingest(row, text) -> int or string: replace a subscription's
# events with those in the fetched text. Answers how many events it wrote or
# removed, none for a text that changed nothing, or an error code. An object
# the feed still lists but that can no longer be written keeps the event it
# had: it is not gone from the feed. A text holding objects none of which can
# be written is one this app cannot read, not an empty calendar: the events
# stay, and it answers invalid.
def subscription_ingest(row, text):
	if type(text) != "string" or len(text) > _SUBSCRIPTION_BYTES_MAXIMUM:
		return "too_large"
	tree = mochi.ical.parse(text)
	if not tree:
		return "invalid"
	groups, timezones = ics_groups(tree, True)
	identity = row["identity"]
	seen = {}
	read = False
	changes = 0
	for uid, components in groups:
		slug = mochi.crypto.hash.sha256(uid)[:32]
		existing = event_by_slug(row["id"], slug)
		if existing:
			seen[existing["id"]] = True
		ics = group_text(components, timezones)
		if not ics or len(ics) > _ICS_MAXIMUM:
			continue
		if existing and existing["etag"] == mochi.crypto.hash.sha256(ics):
			read = True
			continue
		written = event_write(identity, row["id"], slug, ics, existing)
		# The subscription was deleted while this ran: nothing more is written.
		if written == "gone":
			return changes
		if type(written) == "dict":
			seen[written["id"]] = True
			read = True
			changes += 1
	if groups and not read:
		return "invalid"
	gone = [event["id"] for event in mochi.db.rows("select id from events where calendar=?", row["id"]) if event["id"] not in seen]
	events_remove(identity, row["id"], gone)
	return changes + len(gone)

def header_value(headers, name):
	if type(headers) != "dict":
		return ""
	for key in headers.keys():
		if key.lower() == name:
			value = headers[key]
			return value if type(value) == "string" else ""
	return ""

# subscription_get(url, headers={}) -> dict: fetch a subscription's address,
# reading no more of the answer than a subscription may hold: a longer body
# answers large, unread. A core that predates maximum reads it whole, and the
# length is judged after.
def subscription_get(url, headers={}):
	return mochi.url.get(url, {}, headers, maximum=_SUBSCRIPTION_BYTES_MAXIMUM) or {}

# redirect_permission(response) -> string: the url permission a fetch needs
# when it was refused for a redirect to a host no grant covers; "" for any
# other answer, and from a core that does not name the host.
def redirect_permission(response):
	host = response.get("redirect", "") if response.get("status", 0) == 0 else ""
	if type(host) != "string" or not host:
		return ""
	return "url:" + host

# subscription_fetch(row, force=False) -> (bool, string): fetch the URL,
# conditional on what the last fetch reported, and ingest a changed body.
# Backs off on no change or failure. Answers whether anything changed, and the
# url permission a redirect needed (see redirect_permission).
def subscription_fetch(row, force=False):
	headers = {}
	if row["etag"] and not force:
		headers["If-None-Match"] = row["etag"]
	if row["modified"] and not force:
		headers["If-Modified-Since"] = row["modified"]
	response = subscription_get(row["url"], headers)
	status = response.get("status", 0)
	now = mochi.time.now()
	changed = False
	interval = min(row["interval"] * 2, _POLL_MAXIMUM)
	failure = ""
	if response.get("large"):
		failure = "too_large"
	elif status == 304:
		pass
	elif status >= 200 and status < 300:
		result = subscription_ingest(row, response.get("body", ""))
		if type(result) == "string":
			failure = result
		else:
			# An answer that changed no event counts as no change, so a feed
			# that never answers 304 still backs off.
			if result > 0:
				changed = True
				interval = _POLL_BASE
			mochi.db.execute("update calendars set etag=?, modified=? where id=?", header_value(response.get("headers"), "etag"), header_value(response.get("headers"), "last-modified"), row["id"])
	else:
		failure = "status:" + str(status)
	mochi.db.execute("update calendars set interval=?, next=?, fetched=?, failure=? where id=?", interval, now + interval, now, failure, row["id"])
	return (changed, redirect_permission(response))

# === Linked calendars ===
# A linked calendar mirrors one collection on another CalDAV server, reached
# through a connected account core holds the credential for. Each event keeps
# the object's address there and the version the server last answered, and a
# write that could not be pushed is marked dirty for the next sync.

def linked_failure(result):
	code = result.get("error", "") or "transport"
	if "status" in result:
		return code + ":" + str(result["status"])
	return code

# href_key(href) -> string: what an address on another server is compared by,
# the path it names. One made here writes an object's name as it is, and a
# client's name for one, its UID, often holds @ and +; a server may list them
# percent-encoded, as SabreDAV does, and both are the same path. A slash or a
# percent sign encoded in a name, and what is no printing ASCII, stay encoded:
# decoded they would be another path, or no text. Requests name an object as
# its server spells it, where it has.
def href_key(href):
	if len(href) > _HREF_MAXIMUM:
		return href
	path = href
	if "://" in path:
		path = path.split("://", 1)[1]
		slash = path.find("/")
		path = path[slash:] if slash >= 0 else "/"
	if "%" not in path:
		return path
	parts = path.split("%")
	out = [parts[0]]
	for part in parts[1:]:
		code = part[:2]
		if len(code) < 2 or code.lower().strip("0123456789abcdef"):
			out.append("%" + part)
			continue
		letter = chr(int(code, 16))
		if letter >= "!" and letter <= "~" and letter not in "%/?#":
			out.append(letter + part[2:])
		else:
			out.append("%" + code.upper() + part[2:])
	return "".join(out)

# linked_push(calendar, event, created=False, asked=None) -> string: write the
# event to the other server. "" when it took, or when the server already
# holds this version, a push of it having taken and its answer been lost
# (linked_ours), or when the server holds no object at the address the
# event named and the event, still this version, names none now, a delete
# having taken it, which then goes as one of its own; "conflict" when the
# server holds a version this one did not
# know, which then replaces the event here, or, when that version cannot be
# read or stored, leaves the event marked to push again (see linked_replace);
# "large" when that version is too large to read, the event kept here, marked
# to push after a backoff, and the calendar saying so (linked_large);
# "readonly" or "refused" when the server refused it (see linked_refused),
# created saying the event is one the request made; "held" when the server
# answered that it cannot take it yet (see linked_held), the event kept as it
# is here to push again after a backoff, measured from the first such answer
# to the version; else why it failed, with the event marked to push later. A
# version the server holds that an earlier push of the event sent, its answer
# lost, is the calendar's own, and this one is pushed over it, once. asked
# carries what one sync has learnt of the collection (see linked_refusal).
# notify, for a sync no one is there to be told by, tells the user of an edit
# a refusal or a conflict took back (linked_notify). outcome, a dict, is given
# as "replaced" what became of the event when the push met the server's version
# of it (linked_replace).
def linked_push(calendar, event, created=False, asked=None, notify=False, outcome=None):
	href = event["href"] or (calendar["collection"] + event["slug"] + ".ics")
	result = {}
	for attempt in range(2):
		linked_sending(calendar, event)
		result = mochi.caldav.put(calendar["account"], href, event["ics"], event["remote"])
		if not result.get("error"):
			linked_pushed(calendar, event, href, result.get("etag", ""))
			return ""
		if result["error"] != "conflict":
			break
		replaced = linked_replace(calendar, event, event["ics"], href)
		if outcome != None:
			outcome["replaced"] = replaced
		if replaced == "taken":
			return ""
		if replaced == "landed":
			# The event is pushed again over that version only while it is
			# still the version this push sent: one saved since goes with
			# its own push, as does a second earlier one.
			current = event_get(calendar["identity"], event["id"])
			if attempt > 0 or not current or current["calendar"] != calendar["id"] or current["etag"] != event["etag"]:
				return ""
			event = current
			href = event["href"] or href
			continue
		if replaced == "anew":
			# Still this version and naming no object there, a delete having
			# taken the one it named since this push read it: kept here, it
			# goes as an object of its own, at once while this push may try
			# again, else after a backoff, and its writer is answered as
			# saved. A create meeting a conflict that then leaves nothing
			# there went with it (linked_replace).
			current = event_get(calendar["identity"], event["id"])
			if attempt > 0 or not current or current["calendar"] != calendar["id"] or current["etag"] != event["etag"] or current["href"]:
				linked_kept(event)
				linked_wait(event)
				return ""
			event = current
			href = calendar["collection"] + event["slug"] + ".ics"
			continue
		if replaced == "large":
			linked_kept(event)
			return "large"
		if notify and replaced:
			linked_notify(event, "changed" if replaced == "replaced" else replaced)
		if not replaced:
			linked_kept(event)
		return "conflict"
	if linked_forbidden(result):
		return linked_refused(calendar, event, created, linked_refusal(calendar, asked), notify, True, outcome)
	now = mochi.time.now()
	if linked_held(result):
		held = event["held"] or now
		if now - held < _HOLD_MAXIMUM:
			wait = min(max(_LINK_POLL, now - held), _POLL_MAXIMUM)
			mochi.db.execute("update events set dirty=1, retry=?, held=? where id=? and calendar=? and etag=?", now + wait, held, event["id"], calendar["id"], event["etag"])
			return "held"
	if linked_rejected(result) or linked_held(result):
		return linked_refused(calendar, event, created, "refused", notify, True, outcome)
	# A create may have been carried out though its answer never came: one
	# whose event has left the calendar meanwhile has its copy deleted at the
	# next sync, as an answered one's is (linked_pushed).
	if not mochi.db.execute("update events set dirty=1 where id=? and calendar=?", event["id"], calendar["id"]) and not event["href"]:
		linked_pending(calendar, href, "")
	mochi.db.execute("update calendars set failure=? where id=?", linked_failure(result), calendar["id"])
	return linked_failure(result)

# linked_sending(calendar, event): record, before a push of the event is sent,
# the fingerprint of the text it sends (linked_fingerprint) beside those of the
# event's earlier pushes whose answers are not known, its latest
# _PUSHED_MAXIMUM: a push whose answer never comes back, lost on the way or
# its request ended first, may still have been taken, and the version the
# server then holds is the calendar's own (linked_ours). The record goes once
# the server is known to hold the event's own version (linked_pushed,
# linked_taken) or the server's version takes its place. One that names the
# version an earlier push left there keeps it: another push sent over the
# version before, refused once that is named, knows the version there as the
# calendar's own by it.
def linked_sending(calendar, event):
	mark = linked_fingerprint(event["ics"]) + " "
	mochi.db.execute("update events set pushed=( case when length(pushed)>=? then substr(pushed, ?) else pushed end ) || ? where id=? and calendar=? and pushed not like ?",
		len(mark) * _PUSHED_MAXIMUM, len(mark) + 1, mark, event["id"], calendar["id"], "%" + mark + "%")

# linked_pushed(calendar, event, href, etag): a push of the event took, the
# server naming its version etag. The event is marked pushed only while it is
# still the version the push sent, in this calendar: one saved here since
# keeps its mark for its own push, which then goes over the version this push
# left there, named while the event still names the one this push went over,
# and keeps the record of pushes (linked_sending): its own push, sent over
# that version and refused, knows this push's version there by it.
def linked_pushed(calendar, event, href, etag):
	if not mochi.db.execute("update events set href=?, remote=?, dirty=0, retry=0, held=0, pushed='' where id=? and calendar=? and etag=?", href, etag, event["id"], calendar["id"], event["etag"]):
		# Nothing here names href when the event has left the calendar since:
		# a deletion a move queued there stands, and what a create put there
		# after the delete or move that looked for it goes.
		if not mochi.db.execute("update events set href=?, remote=? where id=? and calendar=? and href=? and remote=?", href, etag, event["id"], calendar["id"], event["href"], event["remote"]):
			if not event["href"] and not mochi.db.exists("select id from events where id=? and calendar=?", event["id"], calendar["id"]):
				linked_discard(calendar, href, etag)
			return
	linked_named(calendar["id"], href)

# linked_fingerprint(ics) -> string: what a version of an object on a linked
# calendar's server is known by, so one this calendar pushed is known again
# however the server writes it back: the object as core parses it, which
# leaves out its line folding, line ends, escaping and the case of its names,
# the order of its properties and components left out too, and with them
# what a server writes of its own as it stores an object: the calendar's own
# properties, its zone definitions, the properties it stamps (_STAMPED) and
# its X- properties. Text that does not parse is known by itself, its line
# ends aside.
def linked_fingerprint(ics):
	tree = mochi.ical.parse(ics)
	if not tree:
		return mochi.crypto.hash.sha256(ics.replace("\r\n", "\n"))
	parts = [fingerprint_component(c) for c in tree.get("components", []) if type(c) == "dict" and c.get("name") != "VTIMEZONE"]
	return mochi.crypto.hash.sha256(json.encode(sorted(parts)))

# fingerprint_component(component) -> string: a component as
# linked_fingerprint reads it.
def fingerprint_component(component):
	properties = []
	for p in component.get("properties", []):
		if type(p) != "dict" or p.get("name") in _STAMPED or str(p.get("name", "")).startswith("X-"):
			continue
		properties.append(json.encode([p.get("name", ""), p.get("params") or {}, p.get("value", "")]))
	children = [fingerprint_component(c) for c in component.get("components", []) if type(c) == "dict"]
	return json.encode([component.get("name", ""), sorted(properties), sorted(children)])

# linked_ours(event, ics, text, pushed=None) -> string: whether ics, the
# server's version of the event, is the calendar's own (linked_fingerprint):
# "taken" when it is text, the event's version here; "landed" when it is the
# text of an earlier push of the event whose answer never came back
# (linked_sending), which a later version here is to be pushed over; else "",
# another's. pushed is the record of those pushes to read, the event's as it
# stands now when None.
def linked_ours(event, ics, text, pushed=None):
	theirs = linked_fingerprint(ics)
	if theirs == linked_fingerprint(text):
		return "taken"
	if pushed == None:
		row = mochi.db.row("select pushed from events where id=?", event["id"])
		pushed = row["pushed"] if row else ""
	if theirs in pushed.split(" "):
		return "landed"
	return ""

# linked_version(calendar, event) -> string or None: the version the
# calendar's server holds of the event at its address when that is the
# calendar's own (linked_ours), a push of the event having taken and its
# answer been lost; None when it is another's, or cannot be read. Judged by
# the event as it was read, its record of pushes included, so it holds for an
# event that has left the calendar since.
def linked_version(calendar, event):
	got = mochi.caldav.get(calendar["account"], calendar["collection"], [event["href"]])
	for o in got.get("objects", []):
		if href_key(o["href"]) == href_key(event["href"]):
			if o.get("ics") and linked_ours(event, o["ics"], event["ics"], event["pushed"]):
				return o.get("etag", "")
			return None
	return None

# linked_left(calendar, row) -> (dict, string): delete the copy of an event
# moved out of the calendar that its server holds, at the version row named
# as it was read, or, that refused, at the one there when it is the calendar's
# own, a push of the event whose answer was lost (linked_version): no one
# else's change, and the copy goes at that version, as a delete's does
# (event_delete). The server's answer, and the version it answered about.
def linked_left(calendar, row):
	remote = row["remote"]
	result = mochi.caldav.delete(calendar["account"], row["href"], remote)
	if result.get("error") == "conflict":
		landed = linked_version(calendar, row)
		if landed != None:
			remote = landed
			result = mochi.caldav.delete(calendar["account"], row["href"], remote)
	return (result, remote)

# linked_forbidden(result) -> bool: the other server refused the write as
# forbidden, the account's credential being good.
def linked_forbidden(result):
	return result.get("error") == "unauthorised" and result.get("status") == 403

# linked_rejected(result) -> bool: the other server refused the object itself
# and will again however often it is sent: a 4xx answer about the object (an
# event it will not store, a type or size it does not take), a 403 or 409
# naming the precondition the object fails (RFC 4791 5.3.2: a clash of UIDs,
# data the server does not take), or an object too large to send at all. Not
# one about the credential (401), the collection (404, 410), a version (412),
# the moment (408, 429), what may be stored (a bare 403, see
# linked_forbidden), or one the server may take later (see linked_held). A
# 403 is asked about the calendar first (linked_forbidden) whatever it names.
def linked_rejected(result):
	status = result.get("status", 0)
	if result.get("error") == "large":
		return status == 0 or status == 413
	if status in (403, 409) and result.get("precondition"):
		return True
	return status >= 400 and status < 500 and status not in (401, 403, 404, 408, 410, 412, 429) and not linked_held(result)

# linked_held(result) -> bool: the other server cannot take the object yet,
# and may later: it is locked (423), too early (425), waits on another write
# (424), or in conflict with the collection's state (409). A 409 naming a
# precondition is the object's refusal (linked_rejected); a bare one may be
# that too, from a server that names none, or from a core that hands over no
# answer's body: it is waited out, and taken as the object's refusal once the
# version has been held _HOLD_MAXIMUM from the first such answer (linked_push).
def linked_held(result):
	status = result.get("status", 0)
	if status == 409 and result.get("precondition"):
		return False
	return result.get("error") == "status" and status in (409, 423, 424, 425)

# linked_transient(result) -> bool: the other server could not be reached,
# failed of itself, or cannot take the object yet (linked_held): a write it
# never took goes at the next sync.
def linked_transient(result):
	return result.get("error") == "transport" or result.get("status", 0) >= 500 or linked_held(result)

# linked_readonly(calendar) -> bool or None: the other server's word on
# whether the account may write the collection, from its privilege set; None
# when the server cannot be asked or does not list the collection.
def linked_readonly(calendar):
	listing = mochi.caldav.calendars(calendar["account"])
	if listing.get("error"):
		return None
	for remote in listing.get("calendars", []):
		if href_key(remote["href"]) == href_key(calendar["collection"]):
			return bool(remote.get("readonly"))
	return None

# linked_refused(calendar, event, created, code) -> string: the other server
# refused a write of the event, code being what that says of the calendar
# (see linked_refusal). A server refuses a single object it will not store
# (RFC 4791), so a refusal is that object's own. An object the server holds
# is put back as the server has it, so no edit is left stranded; a new one the
# request made goes again; one written here before, whose earlier push never
# reached the server, stays, to be tried again once it has waited as long
# again as it has been waiting, from five minutes to a day: a sync no one
# asked for tries it no sooner (linked_sync, linked_wait). With notify, an
# edit put back so is told to the user (linked_notify): a save someone is
# waiting on is answered with the refusal instead. pushed says the refusal
# was of a push of the event's version, which stays marked to push again when
# the server's version cannot be put in its place (linked_kept), as one too
# large to read cannot. outcome is linked_push's. Answers code.
def linked_refused(calendar, event, created, code, notify=False, pushed=False, outcome=None):
	if event["href"]:
		replaced = linked_replace(calendar, event)
		if outcome != None:
			outcome["replaced"] = replaced
		if replaced == "large" or replaced == "anew":
			replaced = ""
		if notify and replaced:
			linked_notify(event, replaced)
		if pushed and not replaced:
			linked_kept(event)
	elif created:
		event_delete(calendar["identity"], event, push=False)
	else:
		linked_wait(event)
	return code

# linked_wait(event): the event waits before it is pushed again as long again
# as it has been waiting since it was written, from five minutes to a day: a
# push now would meet the same answer. Only while the event is still at the
# version event was read at, in its calendar: one saved since is pushed at
# once.
def linked_wait(event):
	now = mochi.time.now()
	wait = min(max(_LINK_POLL, now - event["updated"]), _POLL_MAXIMUM)
	mochi.db.execute("update events set retry=? where id=? and calendar=? and etag=?", now + wait, event["id"], event["calendar"], event["etag"])

# linked_kept(event): an edit whose push met a version of the server's that
# could not be put in its place stays marked to push again, so a save no push
# took is never left unmarked, naming a version the server no longer holds.
# Only while the event is still at the version event was read at, in its
# calendar: one saved since is its own push's to mark.
def linked_kept(event):
	mochi.db.execute("update events set dirty=1 where id=? and calendar=? and etag=?", event["id"], event["calendar"], event["etag"])

# linked_large(calendar): the calendar's server holds an object too large to
# read, which the calendar says (calendar_public) until a pull of the whole
# collection meets none (linked_pull), whatever syncs fail or skip their pull
# meanwhile.
def linked_large(calendar):
	mochi.db.execute("update calendars set large=1 where id=?", calendar)

# linked_refusal(calendar, asked=None) -> string: what a write the server
# refused as forbidden says of the calendar: "readonly", marking it so, when
# the server says its collection is, and on nothing else; else "refused".
# asked, a dict one sync carries, keeps the server's answer, so a sync asks
# once however many objects the server refuses.
def linked_refusal(calendar, asked=None):
	if asked != None and "readonly" in asked:
		readonly = asked["readonly"]
	else:
		readonly = linked_readonly(calendar)
		if asked != None:
			asked["readonly"] = readonly
	if readonly == True:
		mochi.db.execute("update calendars set readonly=1 where id=?", calendar["id"])
		return "readonly"
	return "refused"

# linked_discard(calendar, href, remote): delete a copy the calendar's server
# holds that nothing here names, the copy a move made of an event that then
# stayed where it was, at version remote, or, remote empty, the copy a create
# whose answer was lost may have left of an event deleted or moved out since,
# whatever its version: at once, or at the calendar's next sync when the
# server does not take the delete now (linked_pending). A copy changed there
# since the version named is someone's edit, and is let go: the pull brings
# it in. Answers whether the server now holds none there. Only a copy no event
# here claims (linked_unclaimed), but the one leaving, own: a duplicate left
# on the server is harmless, and a live copy deleted is an event lost.
def linked_discard(calendar, href, remote, leaving=""):
	if not linked_unclaimed(calendar, href, leaving):
		return False
	result = mochi.caldav.delete(calendar["account"], href, remote)
	if not result.get("error"):
		return True
	if result["error"] != "conflict":
		linked_pending(calendar, href, remote, leaving)
	return False

# linked_pending(calendar, href, remote): queue the copy at href, at version
# remote, for deletion at the calendar's next sync (linked_deletions), in
# place of one queued there however it was spelt. Until then the pull leaves
# it out, as no event of this calendar's. Only a copy no event here claims
# (linked_unclaimed), but the one leaving.
def linked_pending(calendar, href, remote, leaving=""):
	if not linked_unclaimed(calendar, href, leaving):
		return
	linked_named(calendar["id"], href)
	mochi.db.execute("insert into deletions ( calendar, href, remote, created ) values ( ?, ?, ?, ? ) on conflict ( calendar, href ) do update set remote=excluded.remote, created=excluded.created", calendar["id"], href, remote, mochi.time.now())

# linked_unclaimed(calendar, href, leaving="") -> bool: whether a copy at href
# on a linked calendar's server is no event's of the calendar's here: the
# calendar still linked, and no event in it, but the one leaving, naming href
# or, naming no address yet, to be pushed there.
def linked_unclaimed(calendar, href, leaving=""):
	if not mochi.db.exists("select id from calendars where id=? and kind='linked'", calendar["id"]):
		return False
	key = href_key(href)
	for event in mochi.db.rows("select id, href, slug from events where calendar=? and id!=?", calendar["id"], leaving):
		if href_key(event["href"] or (calendar["collection"] + event["slug"] + ".ics")) == key:
			return False
	return True

# linked_named(calendar, href): an object here names href on the calendar's
# server again, written there or taken from there, so a copy queued for
# deletion at it, however spelt, is no copy to delete: a delete now would take
# the object.
def linked_named(calendar, href):
	for copy in mochi.db.rows("select href from deletions where calendar=?", calendar):
		if href_key(copy["href"]) == href_key(href):
			mochi.db.execute("delete from deletions where calendar=? and href=?", calendar, copy["href"])

# linked_deletions(row) -> string: delete from the calendar's server the
# copies linked_pending queued, each only at the version it was queued at. A
# copy the server will not delete, or that has changed since, is let go and
# comes in with the pull, so nothing anyone wrote there is lost; so is one the
# server still cannot delete once it has waited _DELETION_AGE. One the server
# cannot delete now waits for the next sync, and the sync goes on without it.
# Answers why the server could not be reached at all or refused the account's
# credential, as the rest of the sync would find it, else "".
def linked_deletions(row):
	now = mochi.time.now()
	for copy in mochi.db.rows("select href, remote, created from deletions where calendar=?", row["id"]):
		result = mochi.caldav.delete(row["account"], copy["href"], copy["remote"])
		if result.get("error") and copy["created"] > now - _DELETION_AGE:
			if result["error"] == "transport" or (result["error"] == "unauthorised" and not linked_forbidden(result)):
				return linked_failure(result)
			if linked_transient(result):
				continue
		mochi.db.execute("delete from deletions where calendar=? and href=? and created=?", row["id"], copy["href"], copy["created"])
	return ""

# linked_replace(calendar, event, sent="", href="") -> string: the other
# server's version of the object at href, the event's own address when
# empty, takes the place of the event here, "replaced", or the event goes when
# the server no longer holds it, "deleted", as a new one whose create met a
# conflict that then left nothing there does; unless, still at that version,
# the event has lost since it was read the address it named, "anew", to go as
# an object of its own. "" when the server's version could not be read or
# stored, or the event was saved here since event was read, the event left as
# it is. sent is the text a push or a delete was refused as a conflict for,
# the event's here: a server version that is the calendar's own (linked_ours)
# is no one else's change. That
# very text, a push of it having taken and its answer been lost, names the
# event at that version with the server's text in its place (linked_taken),
# "taken"; the text an earlier push of the event sent, its answer lost, names
# the event at that version and keeps it marked to push over it, "landed". A
# version the server holds but does not hand over is the server's still: the
# event stays, "large" when it is too large to read, which the calendar says
# (linked_large), else "". So does one the answer leaves out while the
# server still lists it: a core that predates telling an object unreadable
# leaves out one the server answers with a status of its own. A version that
# cannot be read or stored here would meet every push of the event again, so
# the event waits as a refused one does (linked_wait). Only the server's
# answer for the object asked for is read: one for any other is no version
# of the event's.
def linked_replace(calendar, event, sent="", href=""):
	address = href or event["href"]
	got = mochi.caldav.get(calendar["account"], calendar["collection"], [address])
	if got.get("error"):
		return ""
	found = None
	for o in got.get("objects", []):
		if href_key(o["href"]) == href_key(address):
			found = o
			break
	if not found:
		listing = mochi.caldav.list(calendar["account"], calendar["collection"])
		if listing.get("error"):
			return ""
		for o in listing.get("objects", []):
			if href_key(o["href"]) == href_key(address):
				linked_wait(event)
				return ""
		# Deleted only while the event is as it was read, in this calendar and
		# naming the address it named then, none for a new one, as the pull
		# deletes one: one saved here since, moved, or that has lost its
		# address, is left. One still at this version that has lost it, a
		# delete having taken the object it named (event_delete), goes as an
		# object of its own, "anew".
		if not mochi.db.execute("delete from events where id=? and calendar=? and href=? and etag=? and updated=? and dirty=?", event["id"], calendar["id"], event["href"], event["etag"], event["updated"], event["dirty"]):
			current = mochi.db.row("select href, etag from events where id=? and calendar=?", event["id"], calendar["id"])
			if event["href"] and current and not current["href"] and current["etag"] == event["etag"]:
				return "anew"
			return ""
		events_forget(calendar["identity"], calendar["id"], event["id"])
		calendar_touch(calendar["id"])
		changes_prune(calendar["identity"])
		return "deleted"
	if not found.get("ics"):
		linked_wait(event)
		if found.get("error") == "large":
			linked_large(calendar["id"])
			return "large"
		return ""
	# Each statement naming the address, as the server spells it, applies only
	# while the event is here, and only then is a deletion queued there let go
	# (linked_named).
	address = found["href"]
	if sent:
		ours = linked_ours(event, found["ics"], sent)
		if ours == "taken":
			linked_taken(calendar, dict(event, href=address), found)
			return "taken"
		if ours == "landed":
			if mochi.db.execute("update events set href=?, remote=?, dirty=1 where id=? and calendar=? and remote=?", address, found.get("etag", ""), event["id"], calendar["id"], event["remote"]):
				linked_named(calendar["id"], address)
			return "landed"
	written = event_write(calendar["identity"], calendar["id"], event["slug"], found["ics"], event, push=False, guard=True)
	if type(written) != "dict":
		if written != "changed":
			linked_wait(event)
		return ""
	if mochi.db.execute("update events set href=?, remote=?, dirty=0, pushed='' where id=? and calendar=? and etag=?", address, found.get("etag", ""), written["id"], calendar["id"], written["etag"]):
		linked_named(calendar["id"], address)
	return "replaced"

# linked_taken(calendar, event, found) -> bool: found, the server's version of
# the event, is the event's own text, a push of it having taken (linked_ours
# "taken"): the event is named at that version with nothing left to push, and
# holds the server's text in place of its own, so what another client changed
# there that a fingerprint leaves out, its X- properties or stamps, goes with
# the next push rather than being written over by it. The text is stored only
# while the event is as it was read, in this calendar, and one saved since is
# left to its own push; one the server's text cannot be stored for keeps its
# own. Answers whether the event's text here changed.
def linked_taken(calendar, event, found):
	etag = event["etag"]
	if mochi.crypto.hash.sha256(found["ics"]) != etag:
		written = event_write(calendar["identity"], calendar["id"], event["slug"], found["ics"], event, push=False, guard=True)
		if type(written) == "dict":
			etag = written["etag"]
	# Named only while the event is here: one moved out meanwhile leaves a
	# deletion its move queued of the copy standing (linked_named).
	if mochi.db.execute("update events set href=?, remote=?, dirty=0, retry=0, held=0, pushed='' where id=? and calendar=? and etag=?", event["href"], found.get("etag", ""), event["id"], calendar["id"], etag):
		linked_named(calendar["id"], event["href"])
	return etag != event["etag"]

# linked_notify(event, outcome): tell the user that a sync took back an edit
# of the event made here: the calendar's server refused it and its version
# is in its place, outcome "replaced" (see linked_refused); the event changed
# there meanwhile and that version is in its place, "changed" (linked_push,
# linked_pull); or the event is gone, the server no longer holding it,
# "deleted". The link opens the calendar at the event, as a reminder's does,
# or at the day it was on. Keyed by the event and the version taken back, so
# a retried send, or a later sync that takes back the same edit again, tells
# it once.
def linked_notify(event, outcome):
	row = event_get(event["identity"], event["id"]) if outcome != "deleted" else None
	shown = row or event
	zone = reminder_zone()
	url = "/calendars/"
	found = linked_occurrence(shown, zone)
	if found:
		url = "/calendars/?view=day&date=" + (found.get("date") or mochi.time.local(found["start"], "date", timezone=zone))
		if row:
			url += "&event=" + row["id"] + "&occurrence=" + str(found.get("occurrence", found["start"]))
	title = event["summary"] or mochi.app.label("notifications.reminder.untitled")
	body = mochi.app.label("notifications.refusal.body")
	if outcome == "changed":
		body = mochi.app.label("notifications.refusal.changed")
	elif outcome == "deleted":
		body = mochi.app.label("notifications.refusal.deleted")
	mochi.service.call("notifications", "send", "refusal", event["id"], title, body, url,
		mochi.app.label("notifications.topic.refusal"), event=event["id"] + ":" + event["etag"])

# linked_occurrence(event, zone) -> dict or None: the occurrence of the event
# (a row of events) that a notice about it opens at. For a series, the one
# under way or next from now, as a reminder names; once the series is over,
# its last; its first only when neither is found, as for an event that does
# not repeat. Each window is bounded as reminders_add reads a series.
def linked_occurrence(event, zone):
	if not event["start"]:
		return None
	text = event["ics"]
	if event.get("recurring") == 1 or recurs(mochi.ical.parse(text) or {}):
		now = mochi.time.now()
		for reach in (_REMINDER_WINDOW, _REMINDER_REACH):
			found = mochi.ical.instances(text, now, now + reach, timezone=zone)
			if found:
				return found[0]
		for reach in (_REMINDER_WINDOW, _REMINDER_REACH):
			found = mochi.ical.instances(text, now - reach, now, timezone=zone)
			if found:
				return found[-1]
	found = mochi.ical.instances(text, event["start"] - _ZONE_OFFSET, event["start"] + _ZONE_OFFSET + 1, timezone=zone)
	return found[0] if found else None

# linked_pull(row, pushed=None) -> (bool, bool) or string: bring the
# collection's objects in: fetch those whose version moved or that are new,
# drop those gone. pushed holds the version, by event, of each edit this
# sync's push tried. The pair is whether anything changed and whether the
# whole collection was covered; a failure code otherwise. A pull of the whole
# collection says whether the server holds an object too large to read
# (linked_large); one cut short can only say that it does.
def linked_pull(row, pushed=None):
	pushed = pushed or {}
	# The events here are read before the server lists its objects: an event
	# pushed between the two is then one the listing holds, never one this
	# pull takes for gone from the server.
	# Both are kept by the path an address names (href_key), however spelt.
	local = {}
	for event in mochi.db.rows("select * from events where calendar=?", row["id"]):
		if event["href"]:
			local[href_key(event["href"])] = event
	# A copy still to be deleted from the server is no event of this one's.
	discarded = {href_key(copy["href"]): True for copy in mochi.db.rows("select href from deletions where calendar=?", row["id"])}
	listing = mochi.caldav.list(row["account"], row["collection"])
	if listing.get("error"):
		return linked_failure(listing)
	remote = {}
	spelt = {}
	for o in listing.get("objects", []):
		key = href_key(o["href"])
		remote[key] = o.get("etag", "")
		spelt[key] = o["href"]
	# An event the server no longer holds goes, unless saved here since it was
	# read, which is left for its own push: the delete itself tests that the
	# row is as the pull read it, in this calendar and at that address, so no
	# save, move or new address can land between the test and the delete. An
	# edit still to push of one that goes is lost with it: the user is told.
	# They go before anything new is written, so an object the server moved
	# to another address finds its uid free there.
	changed = False
	removed = False
	for key in local:
		if key in remote:
			continue
		event = local[key]
		if not mochi.db.execute("delete from events where id=? and calendar=? and href=? and etag=? and updated=? and dirty=?", event["id"], row["id"], event["href"], event["etag"], event["updated"], event["dirty"]):
			continue
		events_forget(row["identity"], row["id"], event["id"])
		if event["dirty"] == 1:
			linked_notify(event, "deleted")
		removed = True
	if removed:
		calendar_touch(row["id"])
		changes_prune(row["identity"])
		changed = True
	# An edit the server could not take yet waits for its next push, unless
	# the server's own version has moved since, which wins. One this sync's
	# push tried and that did not wait for a backoff, its refusal unanswered
	# by the server's version (linked_refused), is that version's to take;
	# any other is left for its own push, a save made while this sync ran
	# among them.
	now = mochi.time.now()
	wanted = [key for key in remote if key not in discarded and (key not in local or local[key]["remote"] != remote[key] or (local[key]["dirty"] == 1 and local[key]["retry"] <= now and pushed.get(local[key]["id"]) == local[key]["etag"]))]
	# Whether every object wanted was asked for, and whether each asked for
	# was settled: the collection counts as covered, its change tag stored
	# (linked_sync), only then, so an object the server did not hand over is
	# asked for again at the next sync, not left until the tag next moves.
	whole = True
	complete = True
	large = False
	for i in range(0, len(wanted), _LINK_BATCH):
		if i >= _LINK_BATCH * _LINK_BATCHES:
			whole = False
			complete = False
			break
		batch = wanted[i:i + _LINK_BATCH]
		got = mochi.caldav.get(row["account"], row["collection"], [spelt[key] for key in batch])
		if got.get("error"):
			return linked_failure(got)
		# Only the objects asked for, each once: an answer naming others, or
		# one again, makes no work here, so a batch costs what it asked for.
		asked = {key: True for key in batch}
		for o in got.get("objects", []):
			key = href_key(o["href"])
			if not asked.get(key):
				continue
			asked[key] = False
			existing = local.get(key)
			if not o.get("ics"):
				# An object the server holds but does not hand over is the
				# server's still, left as it is here: one past the size cap,
				# too large to read, the calendar says so, without the backoff
				# of a sync that failed (linked_sync), and however often it is
				# asked for it stays so; any other is asked for again.
				if o.get("error") == "large":
					large = True
				else:
					complete = False
				continue
			# An edit still to push whose server version is the calendar's
			# own (linked_ours) is no one else's change: named at that
			# version, its own text taken with what the server holds of it
			# (linked_taken), and a later one left to its push.
			if existing and existing["dirty"] == 1:
				ours = linked_ours(existing, o["ics"], existing["ics"])
				if ours == "taken":
					if linked_taken(row, dict(existing, href=o["href"]), o):
						changed = True
					continue
				if ours == "landed":
					mochi.db.execute("update events set href=?, remote=? where id=? and calendar=? and remote=?", o["href"], o.get("etag", ""), existing["id"], row["id"], existing["remote"])
					continue
			slug = existing["slug"] if existing else mochi.crypto.hash.sha256(o["href"])[:32]
			# Written only over the event as it was read: one saved here since,
			# while this pull fetched, is left for its own push.
			written = event_write(row["identity"], row["id"], slug, o["ics"], existing, push=False, guard=True)
			# The calendar was deleted while this ran: nothing more is written.
			if written == "gone":
				return (changed, False)
			if type(written) == "dict":
				mochi.db.execute("update events set href=?, remote=?, dirty=0, pushed='' where id=? and calendar=? and etag=?", o["href"], o.get("etag", ""), written["id"], row["id"], written["etag"])
				changed = True
				# An edit still to push, taken back: the user is told, of the
				# server's version having moved, or of the refusal whose
				# version could not be read when it came (linked_refused).
				if existing and existing["dirty"] == 1:
					linked_notify(existing, "changed" if existing["remote"] != o.get("etag", "") else "replaced")
		# An object asked for that the answer left out.
		if any([asked[key] for key in asked]):
			complete = False
	if whole or large:
		mochi.db.execute("update calendars set large=? where id=?", 1 if large else 0, row["id"])
	return (changed, complete)

# linked_sync(row, force=False) -> bool: delete the copies a refused move
# left on the other server, push what is still to push, then pull what
# changed there. The collection's change tag, where the server keeps one,
# skips the pull when nothing moved; a manual sync never skips it, and tries
# again at once the objects the server refused before taking them, which
# other syncs leave to wait out their backoff. An edit made here that the
# server refuses, or still holds past _HOLD_MAXIMUM, or of an event changed
# or deleted there meanwhile, is put back as the server has it and the user
# told, no one being there to be answered (linked_notify). Returns whether
# anything changed here.
def linked_sync(row, force=False):
	changed = False
	# What this sync learns of the collection, asked once (linked_refusal).
	asked = {}
	# A manual sync asks the server again whether the collection may be
	# written, so a calendar the server has opened since is writable again.
	if force:
		readonly = linked_readonly(row)
		asked["readonly"] = readonly
		if readonly != None and readonly != (row["readonly"] == 1):
			mochi.db.execute("update calendars set readonly=? where id=?", 1 if readonly else 0, row["id"])
			row = dict(row, readonly=1 if readonly else 0)
			changed = True
	failure = linked_deletions(row)
	now = mochi.time.now()
	# The version of each edit this sync pushes, for the pull (linked_pull).
	pushed = {}
	for event in mochi.db.rows("select * from events where calendar=? and dirty=1 and ( ?=1 or retry<=? )", row["id"], 1 if force else 0, now):
		# A refusal is the one object's: the rest still go.
		if failure:
			break
		pushed[event["id"]] = event["etag"]
		code = linked_push(row, event, False, asked, True)
		if code == "conflict" or code == "readonly" or (code == "refused" and event["href"]):
			changed = True
		elif code and code != "refused" and code != "held" and code != "large":
			failure = code
	for event in mochi.db.rows("select * from events where calendar=? and href='' and dirty=0 and ( ?=1 or retry<=? )", row["id"], 1 if force else 0, now):
		# Written before the calendar was linked, or by a pull that could
		# not name it: a push gives it an address.
		if failure:
			break
		code = linked_push(row, event, False, asked)
		if code == "" or code == "readonly":
			changed = True
	if not failure:
		status = mochi.caldav.status(row["account"], row["collection"])
		if status.get("error"):
			failure = linked_failure(status)
		elif force or not status.get("ctag") or status.get("ctag") != row["etag"]:
			result = linked_pull(row, pushed)
			if type(result) == "string":
				failure = result
			else:
				changed = changed or result[0]
				if result[1]:
					mochi.db.execute("update calendars set etag=? where id=?", status.get("ctag", ""), row["id"])
	# A version too large to read is no failure of the sync, and backs
	# nothing off: the calendar says it apart (linked_large), as long as the
	# server holds it, through syncs that fail or skip their pull.
	now = mochi.time.now()
	interval = _LINK_POLL if not failure else min(max(row["interval"], _LINK_POLL) * 2, _POLL_MAXIMUM)
	mochi.db.execute("update calendars set interval=?, next=?, fetched=?, failure=? where id=?", interval, now + interval, now, failure, row["id"])
	return changed

# === Polls ===
# A subscription or linked calendar syncs on a schedule, and a linked one
# also when someone looks at it; one lock keeps two syncs apart.

# poll_lock(calendar) -> string or None: take the calendar's sync lock, so a
# scheduled poll and a refresh never sync it at once. The token frees it.
def poll_lock(calendar):
	now = mochi.time.now()
	token = mochi.uid()
	mochi.db.execute("delete from polls where expires <= ?", now)
	mochi.db.execute("insert into polls ( calendar, token, expires ) values ( ?, ?, ? ) on conflict do nothing", calendar, token, now + 400)
	lock = mochi.db.row("select token from polls where calendar=?", calendar)
	if not lock or lock["token"] != token:
		return None
	return token

def poll_unlock(calendar, token):
	mochi.db.execute("delete from polls where calendar=? and token=?", calendar, token)

# poll_begin(row): book a sync's failure before the sync runs, as though it
# had already run and failed: the interval doubled, the next poll that far off
# and the calendar marked interrupted. A sync that finishes writes all three
# again. One that dies part way - an error, the time limit, a call that never
# returns - has then already backed off and says so, rather than running again
# at the next poll, and the next, for ever. Its lock stays until it expires:
# an app cannot catch an error to free it, and the lock outlasts the longest a
# sync can run, so no two ever overlap.
def poll_begin(row):
	interval = row["interval"]
	if row["kind"] == "linked":
		interval = max(interval, _LINK_POLL)
	interval = min(interval * 2, _POLL_MAXIMUM)
	mochi.db.execute("update calendars set interval=?, next=?, failure='interrupted' where id=?", interval, mochi.time.now() + interval, row["id"])

# linked_stale(row) -> bool: a linked calendar not synced in the last minute,
# and not waiting out the backoff a failed sync booked, one that died part way
# included (poll_begin): the scheduled poll takes that one at its next, so
# someone looking at it, or a CalDAV client's check, starts no sync the backoff
# was set to put off.
def linked_stale(row):
	now = mochi.time.now()
	if row["kind"] != "linked" or row["fetched"] >= now - _LINK_FRESH:
		return False
	return not row["failure"] or row["next"] <= now

# linked_refresh(row) -> bool: sync a linked calendar now, for someone looking
# at it, unless it is fresh or already syncing. The scheduled poll carries on
# from the next time the sync sets. Returns whether anything changed.
def linked_refresh(row):
	if not linked_stale(row):
		return False
	calendar = row["id"]
	token = poll_lock(calendar)
	if not token:
		return False
	# Read again under the lock: a sync that finished since may have made it fresh.
	row = mochi.db.row("select * from calendars where id=?", calendar)
	changed = False
	if row and linked_stale(row):
		poll_begin(row)
		changed = linked_sync(row)
	poll_unlock(calendar, token)
	return changed

def poll_schedule(calendar, delay):
	mochi.schedule.after("schedule_calendars_poll", {"calendar": calendar}, max(delay, 10))

# poll_booked(calendar) -> bool: whether a poll of the calendar is booked. A
# job is gone from the list once it runs, so a poll never finds itself.
def poll_booked(calendar):
	for se in mochi.schedule.list():
		if se.event == "schedule_calendars_poll" and se.data.get("calendar", "") == calendar:
			return True
	return False

# ensure_polls(): a poll scheduled for every subscription, and the daily
# watchdog that re-creates lost ones. One schedule listing covers them all.
def ensure_polls():
	subscriptions = mochi.db.rows("select id, next from calendars where kind='subscription' or kind='linked'")
	if not subscriptions:
		return
	polled = {}
	watchdog = False
	for se in mochi.schedule.list():
		if se.event == "schedule_calendars_poll":
			polled[se.data.get("calendar", "")] = True
		elif se.event == "schedule_calendars_watchdog":
			watchdog = True
	now = mochi.time.now()
	for row in subscriptions:
		if row["id"] not in polled:
			poll_schedule(row["id"], row["next"] - now)
	if not watchdog:
		mochi.schedule.every("schedule_calendars_watchdog", {}, 86400)

def schedule_calendars_watchdog(e):
	if e.source != "schedule":
		return
	ensure_polls()

def schedule_calendars_poll(e):
	if e.source != "schedule":
		return
	calendar = e.data.get("calendar", "")
	row = mochi.db.row("select * from calendars where id=? and ( kind='subscription' or kind='linked' )", calendar)
	if not row:
		return
	now = mochi.time.now()
	token = poll_lock(calendar)
	if not token:
		# Another sync holds the calendar. The poll carries on only through the
		# job it books next, so one that loses to a refresh, a manual poll or a
		# lock left by a sync that died books a retry. A running poll's safety
		# net is a booked poll, so one that loses to another poll books none.
		if not poll_booked(calendar):
			poll_schedule(calendar, 60)
		return
	safety = mochi.schedule.after("schedule_calendars_poll", {"calendar": calendar}, 360)
	if row["next"] <= now:
		poll_begin(row)
		if row["kind"] == "linked":
			linked_sync(row)
		else:
			subscription_fetch(row)
	safety.cancel()
	after = mochi.db.row("select next from calendars where id=?", calendar)
	if after:
		poll_schedule(calendar, after["next"] - mochi.time.now())
	poll_unlock(calendar, token)

# A refresh a CalDAV client's check asked for: one sync, not a schedule of
# its own, which the calendar's scheduled poll already is.
def schedule_calendars_refresh(e):
	if e.source != "schedule":
		return
	row = mochi.db.row("select * from calendars where id=? and kind='linked'", e.data.get("calendar", ""))
	if row:
		linked_refresh(row)

# === Actions: calendars ===

def action_calendars(a):
	identity = a.user.identity.id
	calendars_ensure(identity)
	ensure_polls()
	events_refresh()
	reminders_ensure(identity)
	return {"data": {"calendars": [calendar_public(row) for row in calendars_rows(identity)]}}

def action_calendar_get(a):
	identity = a.user.identity.id
	row = calendar_get(identity, a.input("calendar", ""))
	if not row:
		a.error.label(404, "errors.calendar_not_found")
		return
	return {"data": {"calendar": calendar_public(row)}}

def colour_input(a, fallback):
	colour = a.input("colour", "").strip().lower()
	if not colour:
		return fallback
	if not colour_valid(colour):
		a.error.label(400, "errors.invalid_colour")
		return None
	return colour

def action_calendar_create(a):
	identity = a.user.identity.id
	calendars_ensure(identity)
	name = name_input(a)
	if name == None:
		return
	colour = colour_input(a, _COLOUR_DEFAULT)
	if colour == None:
		return
	id = mochi.entity.create("calendar", name, "private")
	calendar_insert(identity, id, mochi.entity.fingerprint(id), "own", colour)
	return {"data": {"calendar": calendar_public(calendar_get(identity, id))}}

def action_calendar_rename(a):
	identity = a.user.identity.id
	row = calendar_get(identity, a.input("calendar", ""))
	if not row:
		a.error.label(404, "errors.calendar_not_found")
		return
	name = name_input(a)
	if name == None:
		return
	mochi.entity.update(row["id"], name=name)
	calendar_touch(row["id"])
	return {"data": {"calendar": calendar_public(calendar_get(identity, row["id"]))}}

def action_calendar_colour(a):
	identity = a.user.identity.id
	row = calendar_get(identity, a.input("calendar", ""))
	if not row:
		a.error.label(404, "errors.calendar_not_found")
		return
	colour = colour_input(a, "")
	if not colour:
		if colour == "":
			a.error.label(400, "errors.invalid_colour")
		return
	mochi.db.execute("update calendars set colour=?, updated=? where id=?", colour, mochi.time.now(), row["id"])
	devices_sync()
	return {"data": {"calendar": calendar_public(calendar_get(identity, row["id"]))}}

def action_calendar_delete(a):
	identity = a.user.identity.id
	row = calendar_get(identity, a.input("calendar", ""))
	if not row:
		a.error.label(404, "errors.calendar_not_found")
		return
	if row["slug"] in ("default", "birthdays"):
		a.error.label(400, "errors.calendar_fixed")
		return
	calendar_delete(identity, row)
	return {"data": {}}

# scheme(url) -> string: an address as typed, with https:// in front when it
# names no scheme, so "example.com/caldav" reaches the server it names, and
# in place of webcal:// or webcals://, the scheme publishers' subscribe links
# use for a calendar served over HTTPS.
def scheme(url):
	for prefix in ("webcal://", "webcals://"):
		if url[:len(prefix)].lower() == prefix:
			return "https://" + url[len(prefix):]
	if url and "://" not in url:
		return "https://" + url
	return url

# address_name(url) -> string: the name a calendar takes from its address
# when it has none of its own: the host alone, without the login, port, path
# or query the address may carry, or the default calendar name when the host
# is not a usable name.
def address_name(url):
	rest = url.split("//", 1)[1] if "//" in url else url
	rest = rest.split("/", 1)[0].split("?", 1)[0]
	host = rest.split("@")[-1].split(":", 1)[0]
	if not host or length(host) > _NAME_MAXIMUM or not mochi.text.valid(host, "name"):
		return mochi.app.label("calendar.default")
	return host

def action_calendar_subscribe(a):
	identity = a.user.identity.id
	calendars_ensure(identity)
	url = scheme(a.input("url", "").strip())
	if not url.startswith("http://") and not url.startswith("https://") or not mochi.text.valid(url, "url"):
		a.error.label(400, "errors.url_scheme_required")
		return
	if mochi.db.exists("select id from calendars where identity=? and url=?", identity, url):
		a.error.label(400, "errors.subscription_exists")
		return
	colour = colour_input(a, "#94a3b8")
	if colour == None:
		return
	# The grant is asked for here, before any fetch, so the caller's client can
	# raise the consent dialog and try again; and so is the grant for a host
	# the address redirects to.
	mochi.permission.require(url)
	response = subscription_get(url)
	needed = redirect_permission(response)
	if needed:
		mochi.permission.require(needed)
	status = response.get("status", 0)
	if status == 401 or status == 403:
		# A CalDAV address (Google's apidata.googleusercontent.com, an
		# Exchange server) answers with a login challenge; what a subscription
		# takes is the calendar's published iCalendar address.
		a.error.label(400, "errors.calendar_private")
		return
	# A body past the bound is refused as one a longer read would have
	# measured: not a calendar this app can hold.
	large = response.get("large") == True
	if not large and (status < 200 or status >= 300):
		a.error.label(502, "errors.calendar_fetch_failed", status=str(status))
		return
	body = response.get("body", "")
	tree = mochi.ical.parse(body) if not large and type(body) == "string" and len(body) <= _SUBSCRIPTION_BYTES_MAXIMUM else None
	if not tree:
		a.error.label(502, "errors.calendar_invalid")
		return
	name = a.input("name", "").strip() or property_value(tree, "X-WR-CALNAME").strip()
	if not name or length(name) > _NAME_MAXIMUM or not mochi.text.valid(name, "name"):
		name = address_name(url)
	id = mochi.entity.create("calendar", name, "private")
	calendar_insert(identity, id, mochi.entity.fingerprint(id), "subscription", colour, url)
	row = calendar_get(identity, id)
	result = subscription_ingest(row, body)
	now = mochi.time.now()
	if type(result) == "string":
		mochi.db.execute("update calendars set fetched=?, next=?, failure=? where id=?", now, now + _POLL_BASE, result, id)
	else:
		mochi.db.execute("update calendars set etag=?, modified=?, fetched=?, next=? where id=?", header_value(response.get("headers"), "etag"), header_value(response.get("headers"), "last-modified"), now, now + _POLL_BASE, id)
	poll_schedule(id, _POLL_BASE)
	ensure_polls()
	return calendar_answer(a, identity, id)

# The linked calendars someone is looking at, synced when the last sync is
# more than a minute old: the web and Android clients call this as the app
# opens and as it comes back to the foreground.
def action_calendars_refresh(a):
	changed = False
	for row in calendars_rows(a.user.identity.id):
		if row["kind"] == "linked" and linked_refresh(row):
			changed = True
	return {"data": {"changed": changed}}

def action_calendar_poll(a):
	identity = a.user.identity.id
	row = calendar_get(identity, a.input("calendar", ""))
	if not row or not calendar_polled(row):
		a.error.label(404, "errors.calendar_not_found")
		return
	token = poll_lock(row["id"])
	if not token:
		a.error.label(409, "errors.calendar_syncing")
		return
	poll_begin(row)
	needed = ""
	if row["kind"] == "linked":
		changed = linked_sync(row, True)
	else:
		changed, needed = subscription_fetch(row, True)
	poll_unlock(row["id"], token)
	# Asked for once the lock is free, so the retry after the consent dialog
	# is not refused as a sync already under way.
	if needed:
		mochi.permission.require(needed)
	return calendar_answer(a, identity, row["id"], changed=changed)

# calendar_answer(a, identity, id, **extra) -> dict: the answer of an action
# that synced or filled a calendar, the calendar as it now is. One deleted
# while the sync ran is not found.
def calendar_answer(a, identity, id, **extra):
	row = calendar_get(identity, id)
	if not row:
		a.error.label(404, "errors.calendar_not_found")
		return None
	return {"data": dict(extra, calendar=calendar_public(row))}

# === Actions: linked calendars ===

# The connected accounts a calendar can be linked through, each with the
# capabilities it holds now, and the OAuth providers a new account can be
# granted from.
def action_calendar_accounts(a):
	accounts = []
	for account in mochi.account.list("calendar") or []:
		accounts.append({"id": account["id"], "type": account["type"], "label": account.get("label", ""), "identifier": account.get("identifier", ""), "granted": account.get("granted", [])})
	providers = [p["type"] for p in (mochi.account.providers("calendar") or []) if p.get("flow") == "oauth"]
	# An administrator is offered the system settings where a missing
	# provider's sign-in client is entered; anyone else is told to ask one.
	return {"data": {"accounts": accounts, "providers": providers, "administrator": a.user.role == "administrator"}}

# Start the consent that grants calendar access to an OAuth account: a known
# one, or a new one of the provider. Answers the address the browser visits;
# the provider returns it to the target with granted=calendar and the account.
def action_calendar_grant(a):
	provider = a.input("provider", "")
	account = a.input("account", "")
	target = a.input("target", "")
	if not target.startswith("/") or target.startswith("//"):
		a.error.label(400, "errors.invalid_target")
		return
	if account:
		row = mochi.account.get(account)
		if not row:
			a.error.label(404, "errors.account_not_found")
			return
		provider = row["type"]
	if not provider:
		a.error.label(400, "errors.account_not_found")
		return
	# A native app's consent runs in the system browser and returns on the
	# app's own scheme, bound by its PKCE challenge rather than a session.
	if a.input("mode", "") == "mobile":
		return {"data": mochi.account.grant(provider, "calendar", target, account, scheme=a.input("scheme", ""), challenge=a.input("challenge", ""))}
	return {"data": mochi.account.grant(provider, "calendar", target, account)}

# Connect an account a calendar can be linked through, from the subscribe
# wizard: an Apple ID with an app-specific password, or a CalDAV server with
# a login. The account is tried against its server before it is kept, so a
# wrong password is refused here rather than at the calendar list.
def action_calendar_account(a):
	kind = a.input("type", "")
	if kind != "apple" and kind != "caldav":
		a.error.label(400, "errors.invalid_account")
		return
	fields = {}
	for key in ("url", "username", "password", "label"):
		value = a.input(key, "").strip() if key != "password" else a.input(key, "")
		if len(value) > 4096:
			a.error.label(400, "errors.invalid_account")
			return
		if value:
			fields[key] = value
	if not fields.get("username") or not fields.get("password"):
		a.error.label(400, "errors.invalid_account")
		return
	if kind == "apple":
		if not mochi.text.valid(fields["username"], "email"):
			a.error.label(400, "errors.invalid_account")
			return
		fields.pop("url", None)
	else:
		url = scheme(fields.get("url", ""))
		fields["url"] = url
		if not url.startswith("http://") and not url.startswith("https://") or not mochi.text.valid(url, "url"):
			a.error.label(400, "errors.url_scheme_required")
			return
	added = mochi.account.add(kind, **fields)
	if not added or not added.get("id"):
		a.error.label(502, "errors.calendar_unreachable")
		return
	tried = mochi.account.test(added["id"])
	if not tried or not tried.get("success"):
		mochi.account.remove(added["id"])
		a.error.label(502, "errors.account_failed", message=(tried or {}).get("message", ""))
		return
	account = mochi.account.get(added["id"]) or added
	return {"data": {"account": {"id": account["id"], "type": account["type"], "label": account.get("label", ""), "identifier": account.get("identifier", ""), "granted": account.get("granted", ["calendar"])}}}

def account_error(a, result):
	code = result.get("error", "")
	if code == "unauthorised":
		a.error.label(502, "errors.account_unauthorised")
	elif code == "missing":
		a.error.label(404, "errors.account_not_found")
	else:
		a.error.label(502, "errors.calendar_unreachable")

# The calendars an account's server offers, each with the calendar here that
# already mirrors it.
def action_calendar_remote(a):
	identity = a.user.identity.id
	account = a.input("account", "")
	result = mochi.caldav.calendars(account)
	if result.get("error"):
		account_error(a, result)
		return
	linked = {}
	for row in mochi.db.rows("select id, collection from calendars where identity=? and account=?", identity, account):
		linked[row["collection"]] = row["id"]
	calendars = []
	for remote in result.get("calendars", []):
		calendars.append(dict(remote, linked=linked.get(remote["href"], "")))
	return {"data": {"calendars": calendars}}

# Link a calendar here to a collection on the account's server, and bring
# its events in.
def action_calendar_link(a):
	identity = a.user.identity.id
	calendars_ensure(identity)
	account = a.input("account", "")
	collection = a.input("collection", "").strip()
	if not mochi.account.get(account):
		a.error.label(404, "errors.account_not_found")
		return
	if not collection.startswith("http://") and not collection.startswith("https://") or not mochi.text.valid(collection, "url"):
		a.error.label(400, "errors.url_scheme_required")
		return
	if mochi.db.exists("select id from calendars where identity=? and collection=?", identity, collection):
		a.error.label(400, "errors.calendar_linked")
		return
	colour = colour_input(a, _COLOUR_DEFAULT)
	if colour == None:
		return
	name = a.input("name", "").strip()
	if not name or length(name) > _NAME_MAXIMUM or not mochi.text.valid(name, "name"):
		name = address_name(collection)
	# Only a collection the account's server offers: every sync sends the
	# account's credential to it. The server's word, too, on whether this
	# account may write it.
	listing = mochi.caldav.calendars(account)
	if listing.get("error"):
		account_error(a, listing)
		return
	offered = [remote for remote in listing.get("calendars", []) if remote["href"] == collection]
	if not offered:
		a.error.label(404, "errors.calendar_not_found")
		return
	readonly = bool(offered[0].get("readonly"))
	id = mochi.entity.create("calendar", name, "private")
	calendar_insert(identity, id, mochi.entity.fingerprint(id), "linked", colour, account=account, collection=collection, readonly=readonly)
	row = calendar_get(identity, id)
	# A CalDAV client's check can find the new calendar stale and refresh it
	# already; that sync stands in for this one.
	token = poll_lock(id)
	if token:
		poll_begin(row)
		linked_sync(row, True)
		poll_unlock(id, token)
	poll_schedule(id, _LINK_POLL)
	ensure_polls()
	return calendar_answer(a, identity, id)

# === Actions: events ===

def range_input(a):
	start = a.input("start", "")
	finish = a.input("finish", "")
	if not decimal(start) or not decimal(finish) or len(start) > 12 or len(finish) > 12:
		a.error.label(400, "errors.invalid_range")
		return None
	start, finish = int(start), int(finish)
	if finish <= start or finish - start > _RANGE_MAXIMUM:
		a.error.label(400, "errors.invalid_range")
		return None
	return (start, finish)

# Which calendars a request asks about. "calendars" lists the ones wanted, an
# empty list meaning every one; "hidden" lists ones to leave out, so a client
# that keeps the hidden set can ask before it has the calendar list. Either
# may name a calendar by id or fingerprint.
def calendars_selection(a):
	wanted = [c for c in a.input("calendars", "").split(",") if c]
	hidden = [c for c in a.input("hidden", "").split(",") if c]
	return (wanted, hidden)

def calendar_selected(calendar, selection):
	wanted, hidden = selection
	if not wanted and not hidden:
		return True
	names = (calendar["id"], mochi.entity.fingerprint(calendar["id"]))
	if wanted and names[0] not in wanted and names[1] not in wanted:
		return False
	if names[0] in hidden or names[1] in hidden:
		return False
	return True

# The occurrences of every shown calendar in a range, recurrences expanded.
# "truncated" says an event took only its share of them, or the listing
# stopped at its limit; "full" says the second, which a shorter range can
# answer whole, where a share cut it however short the range.
def action_events(a):
	identity = a.user.identity.id
	calendars_ensure(identity)
	span = range_input(a)
	if not span:
		return
	events_refresh()
	start, finish = span
	# The zone the client resolved "auto" to, so floating times and day
	# boundaries agree with what it draws; else the server's own resolution.
	timezone = a.input("timezone", "")
	if timezone and not mochi.text.valid(timezone, "timezone"):
		timezone = ""
	selection = calendars_selection(a)
	out = []
	truncated = False
	for calendar in calendars_rows(identity):
		if not calendar_selected(calendar, selection):
			continue
		if calendar["kind"] == "birthdays":
			out.extend(birthdays_instances(identity, start, finish, calendar["colour"], calendar["id"], timezone))
			continue
		readonly = calendar_readonly(calendar)
		# Every object that may have an occurrence in the range, for the
		# expansion to find: the stored times are read in UTC, so a floating
		# event is taken when they lie within a zone's offset of the range; a
		# series with no end, or one ending no sooner than that; and an event
		# that ends where it starts, at the range's first moment, which counts
		# as in it. Whatever kind the object's first entry is, the expansion
		# lists its events and nothing else, so only an object holding an
		# event is read, as the bounds are: a CalDAV client may put a to-do
		# and events in one object, and a to-do alone lists nothing however
		# often it recurs.
		for row in mochi.db.rows("select id, ics, uid from events where calendar=? and start<? and ( ends=-1 or ends>=? ) and ( component='VEVENT' or ics like '%BEGIN:VEVENT%' )", calendar["id"], finish + _ZONE_OFFSET, start - _ZONE_OFFSET):
			instances = mochi.ical.instances(row["ics"], start, finish, timezone=timezone)
			# An event's share: its first occurrences, and the others' after.
			if len(instances) > _INSTANCES_SHARE:
				instances = instances[:_INSTANCES_SHARE]
				truncated = True
			for instance in instances:
				instance["event"] = row["id"]
				instance["calendar"] = calendar["id"]
				# The event's own colour when it carries one, else its calendar's.
				instance["colour"] = instance.get("colour") or calendar["colour"]
				instance["readonly"] = readonly
				out.append(instance)
				if len(out) >= _INSTANCES_MAXIMUM:
					return {"data": {"instances": instances_sorted(out), "truncated": True, "full": True}}
	return {"data": {"instances": instances_sorted(out), "truncated": truncated, "full": False}}

# Occurrences in time order, whatever calendar or event they came from.
def instances_sorted(instances):
	return sorted(instances, key=lambda i: (i["start"], i["finish"]))

# The first and last moments any shown calendar has something on, so a list
# that scrolls knows where to stop. A recurrence with neither COUNT nor UNTIL,
# and the birthdays calendar, go on for ever: "endless" says so and "last" is
# then the last bounded moment.
def action_events_bounds(a):
	identity = a.user.identity.id
	calendars_ensure(identity)
	events_refresh()
	selection = calendars_selection(a)
	# Unset until something is found: a moment before 1970 is below zero,
	# so 0 cannot stand for "none" while the bounds are gathered.
	first = None
	last = None
	endless = False
	for calendar in calendars_rows(identity):
		if not calendar_selected(calendar, selection):
			continue
		if calendar["kind"] == "birthdays":
			today = birthday_today()
			for contact in birthdays_contacts(identity):
				upcoming = birthday_next(contact, today)
				if upcoming and (first == None or upcoming < first):
					first = upcoming
				endless = True
			continue
		# The objects holding an event, whatever their first entry: a
		# recurring to-do alone would make the list endless. A start of 0 is
		# an object with no times, never a first moment; one before 1970 is.
		# An end of -1 is endless and 0 is an object with no occurrence; one
		# below -1 is a bounded event before 1970.
		row = mochi.db.row("select min(case when start!=0 then start end) as first, max(case when ends!=-1 and ends!=0 then ends end) as last, max(case when ends=-1 then 1 else 0 end) as endless from events where calendar=? and ( component='VEVENT' or ics like '%BEGIN:VEVENT%' )", calendar["id"])
		if row and row["first"] != None and (first == None or row["first"] < first):
			first = row["first"]
		if row and row["last"] != None and (last == None or row["last"] > last):
			last = row["last"]
		if row and row["endless"] == 1:
			endless = True
	return {"data": {"first": first if first != None else 0, "last": last if last != None else 0, "endless": endless}}

def action_event_get(a):
	identity = a.user.identity.id
	row = event_get(identity, a.input("event", ""))
	if not row:
		a.error.label(404, "errors.event_not_found")
		return
	return {"data": {"event": event_full(row)}}

def action_events_batch(a):
	identity = a.user.identity.id
	body = body_json(a)
	ids = body.get("events") if body else None
	if not islist(ids) or len(ids) > 500:
		a.error.label(400, "errors.invalid_request")
		return
	out = []
	for id in ids:
		row = event_get(identity, id) if type(id) == "string" else None
		if row:
			out.append(event_full(row))
	return {"data": {"events": out}}

def event_error(a, code):
	if code == "too_large":
		a.error.label(400, "errors.event_too_large")
	elif code == "gone":
		a.error.label(404, "errors.calendar_not_found")
	elif code == "duplicate":
		a.error.label(409, "errors.event_duplicate")
	elif code == "conflict" or code == "changed":
		a.error.label(412, "errors.event_changed")
	elif code == "readonly":
		a.error.label(400, "errors.calendar_readonly")
	elif code == "refused":
		a.error.label(400, "errors.event_refused")
	elif code == "unauthorised" or code.startswith("unauthorised:"):
		a.error.label(502, "errors.account_unauthorised")
	elif code == "invalid":
		a.error.label(400, "errors.invalid_event")
	else:
		a.error.label(502, "errors.calendar_unreachable")

def action_event_create(a):
	identity = a.user.identity.id
	calendars_ensure(identity)
	body = body_json(a)
	if body == None:
		a.error.label(400, "errors.invalid_event")
		return
	calendar = calendar_get(identity, body.get("calendar", "")) if body.get("calendar") else calendar_preferred(identity, a.user)
	if not calendar:
		a.error.label(404, "errors.calendar_not_found")
		return
	if calendar_readonly(calendar):
		a.error.label(400, "errors.calendar_readonly")
		return
	slug = body.get("slug", "")
	if slug:
		if not slug_valid(slug):
			a.error.label(400, "errors.invalid_event")
			return
		existing = event_by_slug(calendar["id"], slug)
		if existing:
			return {"data": {"event": event_full(existing)}}
	row = event_create(identity, calendar, slug, body.get("components"))
	if type(row) == "string":
		event_error(a, row)
		return
	return {"data": {"event": event_full(row)}}

# event_create(identity, calendar, slug, components) -> row or string: a new
# event of the components, a new uid its own, in the calendar row, which the
# caller has found writable; answers an error code for event_error. A create
# of the same name another request made at once is answered with that event.
def event_create(identity, calendar, slug, components):
	ics = event_text(components, mochi.uid() + "@mochi")
	if ics == None:
		return "invalid"
	row = event_write(identity, calendar["id"], slug, ics)
	if row == "changed" and slug:
		row = event_by_slug(calendar["id"], slug) or row
	return row

def action_event_update(a):
	identity = a.user.identity.id
	body = body_json(a)
	if body == None:
		a.error.label(400, "errors.invalid_event")
		return
	row = event_get(identity, body.get("event", "") if type(body.get("event")) == "string" else "")
	if not row:
		a.error.label(404, "errors.event_not_found")
		return
	# Components present but not a list are refused, as event_text refuses an
	# empty list; absent, the event keeps its text.
	components = (body.get("components") or []) if "components" in body else None
	written = event_update(identity, row, body.get("etag", ""), body.get("calendar"), components)
	if type(written) == "string":
		event_error(a, written)
		return
	return {"data": {"event": event_full(written)}}

# event_update(identity, row, expected, calendar, components) -> row or
# string: the event rewritten from the components, or as it is for None, and
# taken to the calendar named, when that is another; expected is the etag the
# writer read, "" for none. Answers an error code for event_error.
def event_update(identity, row, expected, calendar, components):
	if expected and expected != row["etag"]:
		return "changed"
	current = mochi.db.row("select * from calendars where id=?", row["calendar"])
	if not current or calendar_readonly(current):
		return "readonly"
	target = current
	if calendar and calendar != row["calendar"]:
		target = calendar_get(identity, calendar)
		if not target:
			return "gone"
		if calendar_readonly(target):
			return "readonly"
	ics = row["ics"]
	if components != None:
		ics = event_text(components, row["uid"] or (mochi.uid() + "@mochi"))
		if ics == None:
			return "invalid"
	if target["id"] != row["calendar"]:
		slug = row["slug"]
		if event_by_slug(target["id"], slug):
			slug = row["id"]
			if event_by_slug(target["id"], slug):
				return "duplicate"
		if row["uid"] and mochi.db.exists("select id from events where calendar=? and uid=? and id!=?", target["id"], row["uid"], row["id"]):
			return "duplicate"
		# A linked calendar's server takes the object before anything here
		# changes, so a refusal of any kind leaves the event where it was. A
		# server that cannot be reached now, or failed, takes it at the next
		# sync, as any write.
		pushed = None
		if target["kind"] == "linked":
			href = target["collection"] + slug + ".ics"
			result = mochi.caldav.put(target["account"], href, ics, "")
			if result.get("error") == "conflict":
				return "duplicate"
			if linked_forbidden(result):
				return linked_refusal(target)
			if result.get("error") and not linked_transient(result):
				return "refused" if linked_rejected(result) else linked_failure(result)
			if not result.get("error"):
				pushed = {"href": href, "remote": result.get("etag", "")}
				linked_named(target["id"], href)
		# Stored in its new calendar before the server it leaves deletes its
		# copy: a request that stops between the two leaves the event in both
		# places, never in neither. Only while the event is as it was read: one
		# saved, deleted or moved meanwhile keeps what happened to it, and the
		# copy this request put on the server it was going to goes.
		if not mochi.db.execute("update or ignore events set calendar=?, slug=?, href=?, remote=?, dirty=0, retry=0, held=0, pushed='', updated=? where id=? and identity=? and calendar=? and etag=?",
			target["id"], slug, pushed["href"] if pushed else "", pushed["remote"] if pushed else "", mochi.time.now(), row["id"], identity, row["calendar"], row["etag"]):
			if target["kind"] == "linked":
				href = target["collection"] + slug + ".ics"
				remote = pushed["remote"] if pushed else linked_version(target, dict(row, href=href, ics=ics))
				if remote != None:
					linked_discard(target, href, remote)
			return "changed"
		calendar_touch(row["calendar"], row["id"], 1)
		written = event_write(identity, target["id"], slug, ics, dict(row, calendar=target["id"], slug=slug), push=pushed == None, match=row["etag"])
		code = written if type(written) == "string" else ""
		# One saved or deleted where it went before this request's own text was
		# stored is left as that has it, and the move stands without the text:
		# the copy it left goes all the same.
		refusal = ""
		if code in ("", "changed") and current["kind"] == "linked" and row["href"]:
			result, remote = linked_left(current, row)
			if linked_forbidden(result):
				refusal = linked_refusal(current)
			elif linked_transient(result):
				# The server may have deleted it and lost the answer, as a
				# gateway's 5xx can mean, or cannot delete it yet: the move
				# stands, and the copy is deleted at that calendar's next
				# sync, at the version it was, unless changed there since.
				linked_pending(current, row["href"], remote)
			elif result.get("error") and result["error"] != "missing":
				refusal = result["error"]
			# Changed where it went, the move stands (below), and a copy the
			# server would not delete now is deleted at that calendar's next
			# sync, as linked_discard leaves one: let go there should the
			# server refuse it again, and one changed there since, someone's
			# edit, let go now, for the pull to bring in.
			if refusal and code == "changed" and result["error"] != "conflict":
				linked_pending(current, row["href"], remote)
		elif code in ("", "changed") and current["kind"] == "linked" and row["dirty"] == 1 and row["pushed"]:
			# A create whose answer never came back may have taken: its copy
			# goes, at the address the create was sent to, whatever its
			# version.
			linked_discard(current, current["collection"] + row["slug"] + ".ics", "")
		code = code or refusal
		if code and code != "changed":
			# The move is undone: the event goes back where it was, as it
			# was, unless edited where it went meanwhile, and the copy the
			# server it was going to took goes: one this request put there,
			# or one of the event's own found at its address, never another
			# object a push found there.
			moved = event_get(identity, row["id"])
			if not moved:
				# Taken by the move's own push, which found a conflict and
				# nothing there.
				if type(written) == "string":
					event_restore(identity, row, target, None)
			elif event_restore(identity, row, target, written["etag"] if type(written) == "dict" else moved["etag"]):
				if target["kind"] == "linked" and moved["calendar"] == target["id"] and moved["href"] and (pushed or moved["uid"] == row["uid"]):
					linked_discard(target, moved["href"], moved["remote"])
			return code
		return written
	return event_write(identity, target["id"], row["slug"], ics, row, match=expected)

# series_count(ics, start) -> int: how many occurrences the series' rule
# generates before `start`, the occurrence's place in its series, which a
# COUNT carried onto the series' second half must be shortened by. It counts
# as COUNT does: DTSTART first, dates EXDATE removes included, RDATE's extra
# dates and the changes of single occurrences left out. A changed occurrence
# is named by the date it replaces, never by where it is listed: another
# override may be listed at that place.
def series_count(ics, start):
	tree = mochi.ical.parse(ics) or {}
	components = [c for c in tree.get("components", []) if type(c) == "dict"]
	zones = [c for c in components if c.get("name") == "VTIMEZONE"]
	master = None
	for c in components:
		if c.get("name") == "VEVENT" and not property_value(c, "RECURRENCE-ID"):
			master = c
			break
	if not master:
		return 0
	bare = dict(master, properties=[p for p in master.get("properties", []) if type(p) == "dict" and p.get("name") not in ("EXDATE", "RDATE")])
	text = mochi.ical.format(calendar_wrap([bare], zones))
	if not text:
		return 0
	if start > 0:
		return len(mochi.ical.instances(text, 0, start))
	# An instant before 1970 bounds no listing, which reads 0 and below as no
	# bound: the occurrences before it are counted from the whole series,
	# which a COUNT, the only rule the count shortens, keeps finite.
	rule = property_value(master, "RRULE")
	if type(rule) != "string" or "COUNT=" not in rule.upper():
		return 0
	return len([i for i in mochi.ical.instances(text) if i["start"] < start])

# rule_shortened(components, count) -> list: the components with the master's
# RRULE COUNT reduced by `count`, never below one, or as given when its rule
# has no COUNT.
def rule_shortened(components, count):
	out = []
	for component in components:
		if type(component) != "dict" or component.get("name") != "VEVENT" or property_value(component, "RECURRENCE-ID"):
			out.append(component)
			continue
		properties = []
		for p in component.get("properties", []):
			if type(p) == "dict" and p.get("name") == "RRULE" and type(p.get("value")) == "string":
				parts = []
				for part in p["value"].split(";"):
					if part.upper().startswith("COUNT="):
						remaining = part[6:]
						if decimal(remaining):
							part = "COUNT=" + str(max(1, int(remaining) - count))
					parts.append(part)
				p = dict(p, value=";".join(parts))
			properties.append(p)
		out.append(dict(component, properties=properties))
	return out

# The occurrence at `start` and every one after it become a new event: the
# old one is rewritten to end before it, from the components the client
# sends, and the new one is created from the rest, in one step so the series
# is never left with both halves or neither. `start` is the occurrence's place
# in its series, the listing's `occurrence`: for a changed occurrence the date
# it replaces, not where it is listed. With `copy` the old one is left as it
# is, and the new event is a copy of the series from that occurrence.
def action_event_split(a):
	identity = a.user.identity.id
	body = body_json(a)
	if body == None:
		a.error.label(400, "errors.invalid_event")
		return
	row = event_get(identity, body.get("event", "") if type(body.get("event")) == "string" else "")
	if not row:
		a.error.label(404, "errors.event_not_found")
		return
	halves = event_split(identity, row, body.get("etag", ""), body.get("calendar"), body.get("start"), body.get("components"), body.get("following"), body.get("copy") == True)
	if type(halves) == "string":
		event_error(a, halves)
		return
	return {"data": {"event": event_full(halves["event"]), "following": event_full(halves["following"])}}

# event_split(identity, row, expected, calendar, start, components, following,
# copy) -> dict or string: the series cut at `start` (action_event_split), the
# old half written from `components` and the new one, in the calendar named
# or the series' own, created from `following`; {"event", "following"}, the
# two halves as written, or an error code for event_error.
def event_split(identity, row, expected, calendar, start, components, following, copy):
	if expected and expected != row["etag"]:
		return "changed"
	current = mochi.db.row("select * from calendars where id=?", row["calendar"])
	if not current:
		return "gone"
	# A copy leaves the series as it is, so only a cut needs its calendar
	# writable: a copy may be made out of a calendar that cannot be written.
	if not copy and calendar_readonly(current):
		return "readonly"
	target = current
	if calendar and calendar != row["calendar"]:
		target = calendar_get(identity, calendar)
		if not target:
			return "gone"
	if calendar_readonly(target):
		return "readonly"
	# An instant before 1970 is a negative one, and names an occurrence too;
	# one past what core reads (whole) names none.
	if type(start) != "int" or start > _WHOLE_MAXIMUM or start < -_WHOLE_MAXIMUM or not islist(following):
		return "invalid"
	before = None if copy else event_text(components, row["uid"] or (mochi.uid() + "@mochi"))
	if before == None and not copy:
		return "invalid"
	after = event_text(rule_shortened(following, series_count(row["ics"], start)), mochi.uid() + "@mochi")
	if after == None:
		return "invalid"
	# The new half first: should it fail, the old event is still whole.
	created = event_write(identity, target["id"], "", after)
	if type(created) == "string":
		return created
	if copy:
		return {"event": row, "following": created}
	outcome = {}
	written = event_write(identity, row["calendar"], row["slug"], before, row, match=expected, outcome=outcome)
	if type(written) == "string":
		etag = mochi.crypto.hash.sha256(before)
		# A cut the server refused, its version there unreadable, would be
		# refused at every push and never reach it: the series goes back as
		# it was, while it is still the cut, and is answered as a refused save
		# is.
		undone = False
		if written in ("refused", "readonly") and row["etag"] != etag:
			undone = mochi.db.execute("update events set uid=?, etag=?, ics=?, component=?, summary=?, start=?, finish=?, allday=?, recurring=?, ends=?, stale=?, dirty=?, retry=?, held=?, pushed=?, updated=? where id=? and calendar=? and etag=?",
				row["uid"], row["etag"], row["ics"], row["component"], row["summary"], row["start"], row["finish"], row["allday"], row["recurring"], row["ends"], row["stale"],
				row["dirty"], row["retry"], row["held"], row["pushed"], mochi.time.now(), row["id"], row["calendar"], etag) > 0
			if undone:
				calendar_touch(row["calendar"], row["id"])
				reminders_schedule(event_get(identity, row["id"]))
		# A conflict or a refusal comes after the cut was stored, which stands
		# unless it was undone, the server's version took its place, or the
		# series is here as it was before: it is kept to push though its push
		# met a version there that could not be put in its place
		# (linked_kept), or was saved over since by a writer who read it cut,
		# in its calendar or another it was moved to. The new half stays with
		# a cut that stands, or its occurrences are lost.
		now = event_get(identity, row["id"])
		stored = written in ("conflict", "refused", "readonly") and outcome.get("replaced") not in ("replaced", "deleted")
		if stored and not undone and now and now["etag"] != row["etag"] and series_cut(now["ics"], before, start):
			return {"event": now, "following": created}
		half_discard(identity, target, created)
		return written
	return {"event": written, "following": created}

# series_cut(ics, before, start) -> bool: whether ics lists no more
# occurrences from start on than before does, the first half of a series cut
# there: a version of it, so, that is cut there too.
def series_cut(ics, before, start):
	zone = reminder_zone()
	found = [len([i for i in mochi.ical.instances(text, start, start + _RANGE_MAXIMUM, timezone=zone) if i["start"] >= start]) for text in (ics, before)]
	return found[0] <= found[1]

# half_discard(identity, calendar, half): the new half of a split that did not
# stand goes, here and on its calendar's server: one the server will not delete
# now goes here all the same, its copy there at the calendar's next sync
# (linked_pending), at the version the split made.
def half_discard(identity, calendar, half):
	if not event_delete(identity, half):
		return
	current = event_get(identity, half["id"])
	if current and current["calendar"] == half["calendar"]:
		event_delete(identity, current, push=False)
	if half["href"]:
		linked_pending(calendar, half["href"], half["remote"])

def action_event_delete(a):
	identity = a.user.identity.id
	row = event_get(identity, a.input("event", ""))
	if not row:
		a.error.label(404, "errors.event_not_found")
		return
	expected = a.input("etag", "")
	if expected and expected != row["etag"]:
		a.error.label(412, "errors.event_changed")
		return
	calendar = mochi.db.row("select * from calendars where id=?", row["calendar"])
	if calendar and calendar_readonly(calendar):
		a.error.label(400, "errors.calendar_readonly")
		return
	# One occurrence of a series, or it and every one after it: the series is
	# written without them, and answered as written, unless nothing of it is
	# left, which deletes it whole. "all", and any event that does not repeat,
	# deletes the event.
	scope = a.input("scope", "") or "all"
	if scope not in _SCOPES:
		a.error.label(400, "errors.invalid_request")
		return
	if scope != "all" and row["recurring"] == 1:
		occurrence = whole(a.input("occurrence", ""))
		given = a.input("given", "")
		if occurrence == None or len(given) > _GIVEN_MAXIMUM:
			a.error.label(400, "errors.invalid_event")
			return
		answer = mochi.ical.remove(event_source(row), zone_input(a.input("timezone", "")), scope, occurrence, given=given)
		if ical_refused(a, answer):
			return
		if answer.get("ics"):
			# Written from the event as read here, so only over that version.
			written = ical_write(identity, row, expected or row["etag"], "", occurrence, answer)
			if type(written) == "string":
				event_error(a, written)
				return
			return {"data": {"event": event_full(written["event"])}}
		# Nothing of it left, as core read it here: it goes only as read.
		expected = expected or row["etag"]
	code = event_delete(identity, row, match=expected)
	if code:
		event_error(a, code)
		return
	return {"data": {}}

# === Actions: the editors' iCalendar work ===
# The editors keep only their form. Core reads an event, or an occurrence of
# it, into the form (mochi.ical.draft), and makes what a save, a drag or a
# delete writes (mochi.ical.save, move, remove); these actions write what it
# answers through the same paths as the component actions above.

_SCOPES = ("one", "following", "all")

# event_writable(row) -> bool: whether the calendar an event is in can be
# written.
def event_writable(row):
	calendar = mochi.db.row("select * from calendars where id=?", row["calendar"])
	return calendar != None and not calendar_readonly(calendar)

# The longest reading or date a listing gives an occurrence (Instance.reading,
# Instance.date), with room to spare.
_GIVEN_MAXIMUM = 64

# The furthest instant from 1970 a client may name, in seconds: past the year
# 5000 either way, and well inside the 64-bit number core reads it into.
_WHOLE_MAXIMUM = 100000000000

# whole(value) -> int or None: a whole number as a client sends one, a JSON
# number or ASCII decimal text with its sign, such as an instant in unix
# seconds, within _WHOLE_MAXIMUM of 0; None for anything else.
def whole(value):
	if type(value) == "string":
		if not value or len(value) > 19 or not decimal(value[1:] if value[0] == "-" else value):
			return None
		value = int(value)
	if type(value) != "int" or value > _WHOLE_MAXIMUM or value < -_WHOLE_MAXIMUM:
		return None
	return value

# zone_input(value) -> string: the zone the client shows times in, which its
# form reads and writes them in, else the user's own.
def zone_input(value):
	if type(value) == "string" and value and mochi.text.valid(value, "timezone"):
		return value
	return reminder_zone()

# governing_input(value) -> (dict or None, bool): the override for this and
# future occurrences that governs an occurrence, {"override", "start"}: its
# RECURRENCE-ID as the listing gives it (Instance.override) and where the
# occurrence is listed; an object, or its JSON text in a query. The bool says
# whether the value read: absent reads as None.
def governing_input(value):
	if value == None or value == "":
		return (None, True)
	if type(value) == "string":
		value = json.decode(value, None)
	if type(value) != "dict":
		return (None, False)
	override = whole(value.get("override"))
	start = whole(value.get("start"))
	if override == None or start == None:
		return (None, False)
	return ({"override": override, "start": start}, True)

# ical_refused(a, answer) -> bool: whether core's iCalendar work refused the
# change, answered so: a move the series' rule cannot carry, or input it
# cannot read.
def ical_refused(a, answer):
	if type(answer) != "dict":
		a.error.label(400, "errors.invalid_event")
		return True
	error = answer.get("error")
	if not error:
		return False
	if error == "unmovable":
		a.error.label(400, "errors.event_unmovable")
	else:
		a.error.label(400, "errors.invalid_event")
	return True

# ical_events(value) -> list or None: the events of an object core's
# iCalendar work made, as a client sends components: from its text, or the
# components themselves.
def ical_events(value):
	if islist(value):
		return list(value)
	if type(value) != "string" or not value:
		return None
	tree = mochi.ical.parse(value)
	if not tree:
		return None
	return [c for c in tree.get("components", []) if type(c) == "dict" and c.get("name") != "VTIMEZONE"]

# ical_write(identity, row, expected, calendar, start, answer, copy=False) ->
# dict or string: what core's answer for a save, a drag or a delete says to
# write, written as the component actions write it: {"event"} the event
# rewritten (event_update), taken to `calendar` when that names another;
# {"event", "following"} the series cut at `start`, the occurrence's place in
# it (event_split), a copy from there with `copy`; {"event", "created"} one
# occurrence taken to `calendar` as an event of its own (event_detach), or a
# copy created there, `event` then left as it is. Answers an error code for
# event_error.
def ical_write(identity, row, expected, calendar, start, answer, copy=False):
	if "after" in answer:
		before = None if copy else ical_events(answer.get("before"))
		after = ical_events(answer.get("after"))
		if after == None or (before == None and not copy):
			return "invalid"
		return event_split(identity, row, expected, calendar, start, before, after, copy)
	if "single" in answer:
		series = ical_events(answer.get("series"))
		single = ical_events(answer.get("single"))
		if series == None or single == None:
			return "invalid"
		return event_detach(identity, row, expected, calendar, series, single)
	if "create" in answer:
		components = ical_events(answer.get("create"))
		if components == None:
			return "invalid"
		target = calendar_get(identity, calendar or row["calendar"])
		if not target:
			return "gone"
		if calendar_readonly(target):
			return "readonly"
		created = event_create(identity, target, "", components)
		if type(created) == "string":
			return created
		return {"event": row, "created": created}
	components = ical_events(answer.get("ics"))
	if components == None:
		return "invalid"
	written = event_update(identity, row, expected, calendar, components)
	if type(written) == "string":
		return written
	return {"event": written}

# event_detach(identity, row, expected, calendar, series, single) -> dict or
# string: one occurrence of a series taken to another calendar, where it
# becomes an event of its own: once both calendars are known writable, the
# single event is created there first, then the series written without it,
# and the single event deleted again should the series not be written, as a
# split's new half is (half_discard), so the occurrence is never in both
# calendars.
# {"event", "created"}, the series and the single event as written, or an
# error code for event_error.
def event_detach(identity, row, expected, calendar, series, single):
	if expected and expected != row["etag"]:
		return "changed"
	current = mochi.db.row("select * from calendars where id=?", row["calendar"])
	if not current or calendar_readonly(current):
		return "readonly"
	target = calendar_get(identity, calendar)
	if not target:
		return "gone"
	if calendar_readonly(target):
		return "readonly"
	created = event_create(identity, target, "", single)
	if type(created) == "string":
		return created
	written = event_update(identity, row, expected, "", series)
	if type(written) == "string":
		half_discard(identity, target, created)
		return written
	return {"event": written, "created": created}

# The editor's form for an event or one occurrence of it, read by core from
# the stored event, with the event itself. `occurrence` is the occurrence's
# place in its series, as the listing gives it (an override's the one it
# replaces), `given` the reading or date the listing gives it, and
# `governing` the override for this and future occurrences governing it,
# {"override", "start"} as JSON text. With `copy`, "one" or "all", the form a
# copy of the occurrence or of the whole series opens on, and with `form`
# too, the editor's unsaved form as JSON text, what that form copies as: a
# client posts that one, as an address cannot hold a whole form.
def action_event_open(a):
	identity = a.user.identity.id
	row = event_get(identity, a.input("event", ""))
	if not row:
		a.error.label(404, "errors.event_not_found")
		return
	occurrence = whole(a.input("occurrence", "") or "0")
	given = a.input("given", "")
	governing, read = governing_input(a.input("governing", ""))
	copy = a.input("copy", "")
	form = a.input("form", "")
	if form:
		form = json.decode(form, None)
	if occurrence == None or len(given) > _GIVEN_MAXIMUM or not read or copy not in ("", "one", "all") or (form != "" and (type(form) != "dict" or not copy)):
		a.error.label(400, "errors.invalid_request")
		return
	draft = mochi.ical.draft(event_source(row), zone_input(a.input("timezone", "")), calendar=row["calendar"], occurrence=occurrence, given=given, governing=governing, copy=copy, form=form or None)
	if ical_refused(a, draft):
		return
	return {"data": {"event": event_full(row), "draft": draft}}

# The editor's save: its form written over the event, or over the occurrence
# it was opened on, `occurrence`, for "This event" or "This and following",
# into the calendar the form names; with no event, a new one. Answers the
# event the form goes on as, or for "This and following" the series cut
# there, `event`, and the new one, `following`, which the form goes on as;
# and from core where the occurrence saved now is, `start`, which occurrence
# of its series, `occurrence`, the override for this and future occurrences
# governing it, `override`, and the form it goes on with, `draft`.
def action_event_save(a):
	identity = a.user.identity.id
	calendars_ensure(identity)
	body = body_json(a)
	if body == None or type(body.get("draft")) != "dict":
		a.error.label(400, "errors.invalid_event")
		return
	draft = body["draft"]
	zone = zone_input(body.get("timezone"))
	named = body.get("calendar") or draft.get("calendar")
	if not body.get("event"):
		calendar = calendar_get(identity, named) if named else calendar_preferred(identity, a.user)
		if not calendar:
			a.error.label(404, "errors.calendar_not_found")
			return
		if calendar_readonly(calendar):
			a.error.label(400, "errors.calendar_readonly")
			return
		answer = mochi.ical.save("", draft, zone)
		if ical_refused(a, answer):
			return
		created = event_create(identity, calendar, "", ical_events(answer.get("ics")))
		if type(created) == "string":
			event_error(a, created)
			return
		return {"data": {"event": event_full(created)}}
	row = event_get(identity, body["event"] if type(body["event"]) == "string" else "")
	if not row:
		a.error.label(404, "errors.event_not_found")
		return
	expected = body.get("etag", "")
	if expected and expected != row["etag"]:
		a.error.label(412, "errors.event_changed")
		return
	scope = body.get("scope") or "all"
	occurrence = whole(body.get("occurrence", 0))
	given = body.get("given") or ""
	governing, read = governing_input(body.get("governing"))
	if scope not in _SCOPES or occurrence == None or type(given) != "string" or len(given) > _GIVEN_MAXIMUM or not read:
		a.error.label(400, "errors.invalid_event")
		return
	# An event in a calendar that cannot be written goes no further, its text
	# never handed to core for a write that would be refused.
	if not event_writable(row):
		event_error(a, "readonly")
		return
	# Core tells a move to another calendar by the form's calendar, so the
	# form names the one written to.
	target = row["calendar"]
	if type(named) == "string" and named:
		# Named by id or by fingerprint, it is written to by id, which core
		# compares with the event's own.
		chosen = calendar_get(identity, named)
		target = chosen["id"] if chosen else named
	draft = dict(draft)
	draft["calendar"] = target
	answer = mochi.ical.save(event_source(row), draft, zone, scope=scope, occurrence=occurrence, given=given, governing=governing, calendar=row["calendar"])
	if ical_refused(a, answer):
		return
	# Written from the event as read here, so only over that version.
	written = ical_write(identity, row, expected or row["etag"], target, occurrence, answer)
	if type(written) == "string":
		event_error(a, written)
		return
	# An occurrence taken to another calendar goes on as the event it became.
	out = {"event": event_full(written.get("created") or written["event"])}
	if written.get("following"):
		out["following"] = event_full(written["following"])
	for key in ("start", "occurrence", "override", "draft"):
		if answer.get(key) != None:
			out[key] = answer[key]
	# The form goes on as a new event, the series cut off from the occurrence
	# or the occurrence taken to another calendar, and with its form as opening
	# it there reads it: the client holds that at once, so a save made before
	# it could read it is made over the new event.
	made = written.get("following") or written.get("created")
	if made and answer.get("start") != None:
		at = answer["occurrence"] if answer.get("occurrence") != None else answer["start"]
		ruling = {"override": answer["override"], "start": answer["start"]} if answer.get("override") != None else None
		opened = mochi.ical.draft(event_source(made), zone, calendar=made["calendar"], occurrence=at, governing=ruling)
		if type(opened) == "dict" and opened.get("error") == None:
			out["draft"] = opened
	return {"data": out}

# A drag of an occurrence, `instance` as the listing gave it, to where it was
# dropped, `drop`: a time, a day, the all-day band or another calendar,
# `calendar`, moving or with `copy` copying it, "This event", "This and
# following" or "All events" of a series. `zones` is the preference to draw
# each event in its own zone, which places what was dropped. Answers the
# event as written, `event`; for "This and following" the new series too,
# `following`; and an event a copy, or one occurrence taken to another
# calendar, made, `created`.
def action_event_move(a):
	identity = a.user.identity.id
	body = body_json(a)
	if body == None:
		a.error.label(400, "errors.invalid_event")
		return
	row = event_get(identity, body.get("event", "") if type(body.get("event")) == "string" else "")
	if not row:
		a.error.label(404, "errors.event_not_found")
		return
	expected = body.get("etag", "")
	if expected and expected != row["etag"]:
		a.error.label(412, "errors.event_changed")
		return
	scope = body.get("scope") or "all"
	drop = body.get("drop")
	instance = body.get("instance")
	calendar = body.get("calendar") or ""
	if scope not in _SCOPES or type(drop) != "dict" or type(instance) != "dict" or type(calendar) != "string":
		a.error.label(400, "errors.invalid_event")
		return
	# The occurrence dragged as its series names it: an override's is the one
	# it replaces, wherever it was moved to.
	start = whole(instance.get("occurrence")) if instance.get("occurrence") != None else whole(instance.get("start"))
	if start == None:
		a.error.label(400, "errors.invalid_event")
		return
	copy = body.get("copy") == True
	# Only a copy leaves its event untouched, so only a copy may be made of
	# an event in a calendar that cannot be written.
	if not copy and not event_writable(row):
		event_error(a, "readonly")
		return
	# Core tells whether the occurrence leaves for another calendar by the
	# calendar the instance names, which is the event's as stored here, not as
	# a listing read before a move may still give it.
	instance = dict(instance)
	instance["calendar"] = row["calendar"]
	answer = mochi.ical.move(event_source(row), drop, instance, zone_input(body.get("timezone")), scope=scope, calendar=calendar, copy=copy, zones=body.get("zones") == True)
	if ical_refused(a, answer):
		return
	# Written from the event as read here, so only over that version.
	written = ical_write(identity, row, expected or row["etag"], calendar, start, answer, copy)
	if type(written) == "string":
		event_error(a, written)
		return
	out = {"event": event_full(written["event"])}
	for key in ("following", "created"):
		if written.get(key):
			out[key] = event_full(written[key])
	return {"data": out}

def action_events_changes(a):
	identity = a.user.identity.id
	since = a.input("since", "0") or "0"
	if not decimal(since) or len(since) > 18:
		a.error.label(400, "errors.invalid_since")
		return
	since = int(since)
	latest = mochi.db.row("select max(id) as id from changes")
	version = latest["id"] if latest and latest["id"] else 0
	floor = mochi.db.row("select change from pruned where identity=?", identity)
	if since == 0 or (floor and since < floor["change"]):
		return {"data": {"version": version, "reset": True, "changed": [row["id"] for row in mochi.db.rows("select id from events where identity=?", identity)], "deleted": []}}
	changed = []
	deleted = []
	for row in mochi.db.rows("select event, deleted from changes where identity=? and id>? order by id", identity, since):
		if row["deleted"] == 1:
			deleted.append(row["event"])
		else:
			changed.append(row["event"])
	return {"data": {"version": max(version, since), "reset": False, "changed": changed, "deleted": deleted}}

# === Actions: ICS links ===
# The link others subscribe to: the calendar's fingerprint URL plus a token
# bound to this action and this calendar, kept as a hash only.

def action_link(a):
	identity = a.user.identity.id
	row = calendar_get(identity, a.input("calendar", ""))
	if not row:
		a.error.label(404, "errors.calendar_not_found")
		return
	# mochi.token.create refuses without tokens/create; answered here so the
	# refusal is a clean 403, and before an existing link could be revoked.
	if not mochi.permission.check("tokens/create"):
		a.error.label(403, "errors.not_allowed")
		return
	regenerate = a.input("regenerate", "") == "1"
	existing = mochi.db.row("select hash from links where calendar=?", row["id"])
	if existing and not regenerate:
		return {"data": {"exists": True}}
	if existing:
		mochi.token.delete(existing["hash"])
		mochi.db.execute("delete from links where calendar=?", row["id"])
	token = mochi.token.create("ics", ["ics"], 0, ":calendar/calendar.ics", row["id"])
	if not token:
		a.error.label(500, "errors.failed_to_create_token")
		return
	mochi.db.execute("insert into links ( hash, calendar, created ) values ( ?, ?, ? )", mochi.crypto.hash.sha256(token), row["id"], mochi.time.now())
	return {"data": {"token": token, "path": "/calendars/" + mochi.entity.fingerprint(row["id"]) + "/calendar.ics"}}

def action_link_revoke(a):
	identity = a.user.identity.id
	row = calendar_get(identity, a.input("calendar", ""))
	if not row:
		a.error.label(404, "errors.calendar_not_found")
		return
	links = mochi.db.rows("select hash from links where calendar=?", row["id"])
	for link in links:
		mochi.token.delete(link["hash"])
	mochi.db.execute("delete from links where calendar=?", row["id"])
	return {"data": {"revoked": len(links) > 0}}

# text_escape(s) -> string: s written as an iCalendar text value, as
# mochi.ical.format writes one: backslash, semicolon and comma escaped, and
# each line break as \n.
def text_escape(s):
	s = s.replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,")
	return s.replace("\r\n", "\\n").replace("\n", "\\n").replace("\r", "\\n")

# calendar_joined(objects, name) -> string or None: objects, each the
# components of one stored object, written as one calendar called name, each
# zone once; "" when they hold nothing but zones, None when the writer refuses
# the whole.
def calendar_joined(objects, name):
	components = []
	timezones = {}
	for o in objects:
		for c in o:
			if c.get("name") == "VTIMEZONE":
				timezones[property_value(c, "TZID")] = c
			else:
				components.append(c)
	if not components:
		return ""
	calendar = calendar_wrap(components, list(timezones.values()) + timezones_named(components, timezones))
	if name:
		calendar["properties"].append({"name": "X-WR-CALNAME", "params": {}, "value": name})
	return mochi.ical.format(calendar)

# calendar_text(row) -> string: the whole calendar as one iCalendar text. An
# object is stored as its source wrote it - a linked calendar's server, a
# CalDAV client - so one the writer refuses would fail the whole text: when
# the calendar as a whole cannot be written, each object is tried alone and
# those refused are left out.
def calendar_text(row):
	name = mochi.entity.name(row["id"]) or ""
	objects = []
	if row["kind"] == "birthdays":
		texts = [o["ics"] for o in [birthday_object(contact) for contact in birthdays_contacts(row["identity"])] if o]
	else:
		texts = [event["ics"] for event in mochi.db.rows("select ics from events where calendar=?", row["id"])]
	for ics in texts:
		tree = mochi.ical.parse(ics)
		if tree:
			objects.append([c for c in tree.get("components", []) if type(c) == "dict"])
	text = calendar_joined(objects, name)
	if text == None:
		objects = [o for o in objects if mochi.ical.format(calendar_wrap(o)) != None]
		text = calendar_joined(objects, name)
	if not text:
		# An empty VCALENDAR is not valid; a placeholder keeps the link usable.
		return "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:" + _PRODID + "\r\nX-WR-CALNAME:" + text_escape(name) + "\r\nEND:VCALENDAR\r\n"
	# A description stored as HTML, as a Google calendar writes it, goes out
	# as its text with the HTML beside it, since other clients read
	# DESCRIPTION as plain text. A core without the call serves it as stored.
	if hasattr(mochi.ical, "plain"):
		text = mochi.ical.plain(text)
	return text

# Public, token-gated. An anonymous request runs as the calendar's owner, so
# the token is the only gate and nothing falls through to ownership.
def action_ics(a):
	calendar = a.input("calendar", "")
	row = None
	# access-ok: finds the routed calendar by id or fingerprint; nothing is answered without its link token below
	for candidate in mochi.db.rows("select * from calendars"):
		if candidate["id"] == calendar or mochi.entity.fingerprint(candidate["id"]) == calendar:
			row = candidate
	if not row:
		a.error.label(404, "errors.calendar_not_found")
		return
	token = a.input("token", "")
	if not token or not mochi.db.exists("select hash from links where calendar=? and hash=?", row["id"], mochi.crypto.hash.sha256(token)):
		a.error.label(403, "errors.access_denied")
		return
	a.header("Content-Type", "text/calendar; charset=utf-8")
	a.header("Cache-Control", "private, max-age=300")
	a.print(calendar_text(row))

# === Actions: import and export ===
# An import uploads an iCalendar file once and writes its objects into one
# calendar in rounds the client repeats, each stopping after _IMPORT_BATCH
# objects or _IMPORT_ROUND seconds, so a years-long export never meets the
# Starlark time limit and the client can show progress. The file
# waits between rounds under imports/ in the app's storage and is removed after
# the last round; one an abandoned import left is removed by a later import.

_IMPORT_BATCH = 200
_IMPORT_ROUND = 20
_IMPORT_STALE = 86400

def import_sweep():
	if not mochi.file.exists("imports"):
		return
	for entry in mochi.file.list("imports") or []:
		name = entry.get("name", "") if type(entry) == "dict" else entry
		if not name:
			continue
		age = mochi.file.age("imports/" + name)
		if age != None and age > _IMPORT_STALE:
			mochi.file.delete("imports/" + name)

# Each round answers what it wrote: an object whose uid the calendar already
# holds is skipped, so importing a file twice adds nothing the second time, an
# object with no uid included (see ics_groups).
def action_calendar_import(a):
	identity = a.user.identity.id
	row = calendar_get(identity, a.input("calendar", ""))
	if not row:
		a.error.label(404, "errors.calendar_not_found")
		return
	if calendar_readonly(row):
		a.error.label(400, "errors.calendar_readonly")
		return
	offset = a.input("offset", "0")
	if not decimal(offset) or len(offset) > 9:
		a.error.label(400, "errors.invalid_request")
		return
	offset = int(offset)
	staged = a.input("import", "")
	if staged:
		# A staged import is named as mochi.uid() names it, and nothing else
		# reaches the file calls.
		if not mochi.text.valid(staged, "id") or not mochi.file.exists("imports/" + staged):
			a.error.label(404, "errors.import_not_found")
			return
	else:
		files = a.files("file")
		if not files:
			a.error.label(400, "errors.import_file_required")
			return
		# Refused on the size it arrived with, before it is stored or read.
		if files[0]["size"] > _SUBSCRIPTION_BYTES_MAXIMUM:
			a.error.label(400, "errors.import_too_large")
			return
		import_sweep()
		staged = mochi.uid()
		a.upload("file", "imports/" + staged, maximum=_SUBSCRIPTION_BYTES_MAXIMUM)
	path = "imports/" + staged
	# Read no larger than the bound, on every round: None for a larger file.
	data = mochi.file.read(path, _SUBSCRIPTION_BYTES_MAXIMUM)
	if data == None:
		mochi.file.delete(path)
		a.error.label(400, "errors.import_too_large")
		return
	text = str(data)
	tree = mochi.ical.parse(text) if text else None
	if not tree:
		mochi.file.delete(path)
		a.error.label(400, "errors.import_invalid")
		return
	groups, timezones = ics_groups(tree)
	if offset > len(groups):
		a.error.label(400, "errors.invalid_request")
		return
	started = mochi.time.now()
	counts = {"imported": 0, "skipped": 0, "failed": 0}
	reached = offset
	for index in range(offset, len(groups)):
		if index - offset >= _IMPORT_BATCH or (index > offset and mochi.time.now() - started >= _IMPORT_ROUND):
			break
		uid, components = groups[index]
		ics = group_text(components, timezones)
		written = event_write(identity, row["id"], "", ics) if ics else "invalid"
		# The calendar was deleted while this round ran: nothing more is
		# written to it.
		if written == "gone":
			mochi.file.delete(path)
			a.error.label(404, "errors.calendar_not_found")
			return
		if type(written) == "dict":
			counts["imported"] += 1
		elif written == "duplicate":
			counts["skipped"] += 1
		else:
			counts["failed"] += 1
		reached = index + 1
	finished = reached >= len(groups)
	if finished:
		mochi.file.delete(path)
	return {"data": {"import": staged, "offset": reached, "total": len(groups), "imported": counts["imported"], "skipped": counts["skipped"], "failed": counts["failed"], "finished": finished}}

# The whole calendar as one iCalendar file, any calendar the user has: their
# own, a linked or subscribed one, or the birthdays calendar.
def action_calendar_export(a):
	identity = a.user.identity.id
	row = calendar_get(identity, a.input("calendar", ""))
	if not row:
		a.error.label(404, "errors.calendar_not_found")
		return
	a.header("Content-Type", "text/calendar; charset=utf-8")
	a.header("Content-Disposition", "attachment; filename=\"calendar.ics\"")
	a.print(calendar_text(row))

# === Actions: preferences ===

# "zones" shows each event at its own wall-clock time, each end in the zone it
# was written in, rather than converted into the user's zone. "calendar" is
# the calendar a new event goes in, one the user can write to; empty means the
# built-in default calendar. "allday" is where a day's all-day events go among
# its timed ones in the month, multiweek and list views, "first" or "last".
# "week" "numbers" draws each week's ISO number in the month and multiweek
# views and the month pickers.
_PREFERENCES = {"hours": {"start": 8, "finish": 17}, "days": [1, 2, 3, 4, 5], "multiweek": {"weeks": 4, "previous": 0}, "duration": 60, "reminder": _REMINDER_DEFAULT, "view": "month", "zones": False, "calendar": "", "allday": "first", "week": {"numbers": False}}

def preferences_read(a):
	return preferences_load(a.user)

# The preferences of a user object, a request's or a schedule's.
def preferences_load(user):
	stored = json.decode(user.preference.get("calendars") or "{}", None)
	out = {}
	for key in _PREFERENCES:
		out[key] = stored.get(key, _PREFERENCES[key]) if type(stored) == "dict" else _PREFERENCES[key]
	return out

# calendar_preferred(identity, user): the calendar a new event goes in when
# nothing names one: the user's chosen calendar while it exists and can be
# written, else the built-in default calendar, which cannot be deleted.
def calendar_preferred(identity, user):
	chosen = preferences_load(user)["calendar"]
	row = calendar_get(identity, chosen) if type(chosen) == "string" and chosen else None
	if row and not calendar_readonly(row):
		return row
	return calendar_by_slug(identity, "default")

def action_preferences_get(a):
	return {"data": {"preferences": preferences_read(a)}}

def bounded(value, low, high, fallback):
	if type(value) != "int" or value < low or value > high:
		return fallback
	return value

def action_preferences_set(a):
	body = body_json(a)
	if body == None:
		a.error.label(400, "errors.invalid_preferences")
		return
	current = preferences_read(a)
	hours = body.get("hours", current["hours"])
	if type(hours) != "dict":
		hours = current["hours"]
	start = bounded(hours.get("start"), 0, 23, current["hours"]["start"])
	finish = bounded(hours.get("finish"), 1, 24, current["hours"]["finish"])
	if finish <= start:
		a.error.label(400, "errors.invalid_preferences")
		return
	days = body.get("days", current["days"])
	if not islist(days) or [d for d in days if type(d) != "int" or d < 0 or d > 6]:
		days = current["days"]
	multiweek = body.get("multiweek", current["multiweek"])
	if type(multiweek) != "dict":
		multiweek = current["multiweek"]
	view = body.get("view", current["view"])
	if view not in ("day", "week", "multiweek", "month", "list"):
		view = current["view"]
	zones = body.get("zones", current["zones"])
	if type(zones) != "bool":
		zones = current["zones"]
	allday = body.get("allday", current["allday"])
	if allday not in ("first", "last"):
		allday = current["allday"]
	week = body.get("week", current["week"])
	if type(week) != "dict":
		week = current["week"]
	numbers = week.get("numbers", current["week"]["numbers"])
	if type(numbers) != "bool":
		numbers = current["week"]["numbers"]
	# A calendar named here must be one the user can write to; one kept from
	# before that has since gone, or become read-only, is let go.
	calendar = body.get("calendar", current["calendar"])
	if type(calendar) != "string":
		calendar = current["calendar"]
	if calendar:
		row = calendar_get(a.user.identity.id, calendar)
		if not row or calendar_readonly(row):
			if "calendar" in body:
				a.error.label(400, "errors.invalid_preferences")
				return
			calendar = ""
		else:
			calendar = row["id"]
	out = {
		"hours": {"start": start, "finish": finish},
		"days": sorted(set(days)) if days else [],
		"multiweek": {"weeks": bounded(multiweek.get("weeks"), 2, 8, current["multiweek"]["weeks"]), "previous": bounded(multiweek.get("previous"), 0, 2, current["multiweek"]["previous"])},
		"duration": bounded(body.get("duration", current["duration"]), 0, 1440, current["duration"]),
		"reminder": bounded(body.get("reminder", current["reminder"]), -1, 10080, current["reminder"]),
		"view": view,
		"zones": zones,
		"calendar": calendar,
		"allday": allday,
		"week": {"numbers": numbers},
	}
	a.user.preference.set("calendars", json.encode(out))
	return {"data": {"preferences": out}}

# === Actions: device tokens ===
# The credential a CalDAV client holds: the dav scope, bound to the caldav
# route, one per device, never expiring because it is bound.

def token_name_input(a):
	name = a.input("name", "").strip()
	if not name:
		a.error.label(400, "errors.name_is_required")
		return None
	if length(name) > 100:
		a.error.label(400, "errors.token_name_is_too_long_max_100_characters")
		return None
	return name

def action_token_create(a):
	name = token_name_input(a)
	if name == None:
		return
	if not mochi.permission.check("tokens/create"):
		a.error.label(403, "errors.not_allowed")
		return
	token = mochi.token.create(name, ["dav"], 0, "caldav/*path", "")
	if not token:
		a.error.label(500, "errors.failed_to_create_token")
		return
	# The engine ignores the username; the account's address is what a
	# client asks for and what the user expects to type.
	return {"data": {"token": token, "username": a.user.username}}

# Only the device credentials: the app's ICS link tokens are bound to the
# calendar address and are revoked from the calendar, not from the device list.
def action_token_list(a):
	# Every device credential the user holds, whichever app minted it: one
	# password serves contacts and calendars, so both apps list the same
	# devices. The dav scope leaves the app's ICS link tokens out.
	# The username rides along so the connect dialog can show it before any
	# device is created.
	return {"data": {"tokens": mochi.token.list("dav") or [], "username": a.user.username}}

def action_token_delete(a):
	hash = a.input("hash", "").strip()
	if not hash or len(hash) > 128:
		a.error.label(400, "errors.invalid_token_hash")
		return
	return {"data": {"ok": mochi.token.delete(hash)}}

# === CalDAV ===
# Core serves the caldav/*path route with its DAV engine and calls these as
# the server for the authenticated identity (core/server/dav.go). A collection
# is a calendar named by its slug, an object an event named by its slug, and
# the object travels as iCalendar text. Subscriptions and birthdays are
# read-only collections.

def dav_caller(context):
	return type(context) == "dict" and context.get("_server") == True

# dav_collection(row) -> dict: a calendar as the engine lists it. version is
# the change token a client compares before it lists the events (getctag): the
# calendar's own id with its count of changes, since a calendar deleted and
# made again under its slug counts from nothing. The birthdays calendar's
# events follow the contacts in another app and today's date, neither of which
# moves its count, so its tag is derived from them; without one, as with a
# people app too old to answer it, a client always lists the events.
def dav_collection(row):
	collection = {"slug": row["slug"], "name": mochi.entity.name(row["id"]) or "", "description": "", "readonly": calendar_readonly(row), "components": ["VEVENT"]}
	if row["kind"] != "birthdays":
		collection["version"] = row["id"] + "-" + str(row["version"])
	else:
		version = birthdays_version(row["identity"])
		if version:
			collection["version"] = row["id"] + "-" + version
	return collection

def function_dav_collections(context, identity, collection=None):
	if not dav_caller(context) or not identity:
		return []
	calendars_ensure(identity)
	events_refresh()
	if collection != None:
		row = calendar_by_slug(identity, collection)
		rows = [row] if row else []
	else:
		rows = calendars_rows(identity)
	# A client checking a linked calendar gets it synced in the background,
	# so another server's change reaches it on its next check rather than
	# after the scheduled poll.
	for row in rows:
		if linked_stale(row):
			mochi.schedule.after("schedule_calendars_refresh", {"calendar": row["id"]}, 0)
	return [dav_collection(row) for row in rows]

def function_dav_collection_create(context, identity, collection, name="", description=""):
	if not dav_caller(context):
		return {"error": "forbidden"}
	if not identity or not slug_valid(collection):
		return {"error": "invalid"}
	if calendar_by_slug(identity, collection):
		return {"error": "exists"}
	calendars_ensure(identity)
	label = name.strip() if type(name) == "string" else ""
	if not label or length(label) > _NAME_MAXIMUM or not mochi.text.valid(label, "name"):
		label = collection
	id = mochi.entity.create("calendar", label, "private")
	# Two MKCALENDARs for one slug at once both pass the check above. The
	# unique index decides; the loser drops the entity it made and answers as
	# a sequential duplicate would, rather than failing on the constraint.
	calendar_insert(identity, id, collection, "own", _COLOUR_DEFAULT, ignore=True)
	row = calendar_by_slug(identity, collection)
	if row["id"] != id:
		mochi.entity.delete(id)
		return {"error": "exists"}
	return {"slug": collection}

def function_dav_collection_delete(context, identity, collection):
	if not dav_caller(context):
		return {"error": "forbidden"}
	row = calendar_by_slug(identity, collection) if identity else None
	if not row:
		return {"error": "not_found"}
	if row["slug"] in ("default", "birthdays"):
		return {"error": "forbidden"}
	calendar_delete(identity, row)
	return {}

def dav_object(row):
	return {"name": row["slug"], "etag": row["etag"], "updated": row["updated"], "ics": row["ics"]}

def function_dav_objects(context, identity, collection, names=None, start=None, finish=None, data=True, offset=None, limit=None):
	if not dav_caller(context):
		return {"error": "forbidden"}
	calendar = calendar_by_slug(identity, collection) if identity else None
	if not calendar:
		return {"error": "not_found"}
	events_refresh()
	if calendar["kind"] == "birthdays":
		# Only the birthdays named are read and written: core reads the
		# calendar by pages of names, and each page costs only its own.
		contacts = birthdays_contacts(identity, names)
		if names != None:
			wanted = {n: True for n in names}
			contacts = [c for c in contacts if c["id"] in wanted]
		objects = [o for o in [birthday_object(contact) for contact in contacts] if o]
		# A page of them, as a page of a calendar's own is answered below.
		if offset != None:
			objects = objects[offset:offset + (limit or 100)]
		if not data:
			return [{"name": o["name"], "etag": o["etag"], "updated": 0} for o in objects]
		return objects
	# The range a query names, read from the columns each object stores: for
	# the objects themselves, and for their names alone, which a range's
	# objects can then be fetched by.
	conditions = ["calendar=?"]
	values = [calendar["id"]]
	if finish != None:
		conditions.append("start<?")
		values.append(finish)
	if start != None:
		# An event that ends where it starts is in a range it starts in, its
		# first moment included; an open-ended object's finish is 0, a
		# series' always and another's when part of it recurs. An object with
		# no times starts at 0 and is open-ended too: core asks for a range
		# only for an event or journal entry filter, which such an object
		# never matches, and for every object for a to-do's, which a to-do
		# with no times matches whatever its range.
		conditions.append("( finish=0 or finish>? or ( finish=start and start>=? ) or recurring=1 )")
		values.extend([start, start])
	ranged = " and ".join(conditions)
	if not data:
		rows = mochi.db.rows("select slug, etag, updated from events where " + ranged + " order by created, id", *values)
		return [{"name": row["slug"], "etag": row["etag"], "updated": row["updated"]} for row in rows]
	if names != None:
		wanted = [n for n in names if slug_valid(n)]
		rows = []
		for i in range(0, len(wanted), 200):
			chunk = wanted[i:i + 200]
			rows.extend(mochi.db.rows("select * from events where calendar=? and slug in (" + ", ".join(["?"] * len(chunk)) + ")", [calendar["id"]] + chunk))
	elif start != None or finish != None:
		# A page of a range is ordered past its starts by id, so no object
		# falls between two pages or into both.
		if offset != None:
			rows = mochi.db.rows("select * from events where " + ranged + " order by start, id limit ? offset ?", *(values + [limit or 100, offset]))
		else:
			rows = mochi.db.rows("select * from events where " + ranged + " order by start", *values)
	elif offset != None:
		rows = mochi.db.rows("select * from events where calendar=? order by created, id limit ? offset ?", calendar["id"], limit or 100, offset)
	else:
		rows = mochi.db.rows("select * from events where calendar=? order by created, id", calendar["id"])
	return [dav_object(row) for row in rows]

def function_dav_put(context, identity, collection, name, ics, match="", absent=False, uid="", component="", summary="", start=0, finish=0, allday=False, recurring=False):
	if not dav_caller(context):
		return {"error": "forbidden"}
	calendar = calendar_by_slug(identity, collection) if identity else None
	if not calendar:
		return {"error": "not_found"}
	if calendar_readonly(calendar):
		return {"error": "readonly"}
	if not slug_valid(name):
		return {"error": "invalid"}
	row = event_by_slug(calendar["id"], name)
	if absent and row:
		return {"error": "conflict"}
	if match == "*" and not row:
		return {"error": "conflict"}
	if match and match != "*" and (not row or row["etag"] != match):
		return {"error": "conflict"}
	# Written only while the object is still at the version the client's
	# If-Match named, as it was when checked above: of two writes over the
	# same version at once, the second is refused, not written over the first.
	written = event_write(identity, calendar["id"], name, ics, row, match=match if match != "*" else "")
	if written == "changed" and not absent and not match:
		# A write with no precondition meeting another at its name since the
		# look above, a create there or a delete of the object there, goes
		# over what that left, once, the last writer winning, as it would
		# have had it come second.
		written = event_write(identity, calendar["id"], name, ics, event_by_slug(calendar["id"], name))
	if type(written) == "string":
		# The linked calendar's server refused the object: the client is
		# refused it as the collection would refuse it; one changed or gone
		# since the precondition was checked fails that precondition.
		if written == "changed":
			return {"error": "conflict"}
		if written == "gone":
			return {"error": "not_found"}
		return {"error": "forbidden" if written == "refused" else written}
	return {"name": name, "etag": written["etag"], "updated": written["updated"]}

def function_dav_delete(context, identity, collection, name, match="", absent=False):
	if not dav_caller(context):
		return {"error": "forbidden"}
	calendar = calendar_by_slug(identity, collection) if identity else None
	if not calendar:
		return {"error": "not_found"}
	if calendar_readonly(calendar):
		return {"error": "readonly"}
	row = event_by_slug(calendar["id"], name)
	if not row:
		return {"error": "not_found"}
	if absent or (match and match != "*" and match != row["etag"]):
		return {"error": "conflict"}
	# Deleted only while still at the version the client's If-Match named.
	code = event_delete(identity, row, match=match if match != "*" else "")
	if code == "conflict":
		return {"error": "conflict"}
	if code == "readonly" or code == "refused":
		return {"error": "forbidden"}
	if code:
		return {"error": "unreachable"}
	return {}
