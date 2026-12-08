// Copyright © 2026 Mochisoft OÜ
// SPDX-License-Identifier: AGPL-3.0-only
// This file is part of Mochi, licensed under the GNU AGPL v3 with the
// Mochi Application Interface Exception - see license.txt and license-exception.md.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from '@tanstack/react-router'
import { Trans, useLingui } from '@lingui/react/macro'
import {
  AuthenticatedLayout,
  ConfirmDialog,
  CreateEntityDialog,
  MiniMonth,
  ResponsiveDialog,
  ResponsiveDialogContent,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
  SidePanel,
  SidePanelBody,
  SidePanelHeader,
  SidePanelTitle,
  colourCheckbox,
  connectionErrorMessage,
  getErrorMessage,
  lazyPart,
  shellSaveBlob,
  toast,
  toastAction,
  useLazyPart,
  usePreloadWhenIdle,
  useScreenSize,
  type CreateEntityValues,
  type NavItem,
  type NavMenuItem,
  type SidebarData,
} from '@mochi/web'
import {
  CalendarDays,
  CircleAlert,
  Copy,
  Download,
  Eye,
  Loader2,
  Palette,
  Pencil,
  Plus,
  RefreshCw,
  Rss,
  Settings,
  Settings2,
  Smartphone,
  Trash2,
  Upload,
} from 'lucide-react'
import { calendarsApi } from '@/api/calendars'
import type { Calendar } from '@/api/types/calendars'
import { useCalendarContext } from '@/context/calendar-context'
import {
  useCreateCalendarMutation,
  useDeleteCalendarMutation,
  usePollCalendarMutation,
} from '@/hooks/use-calendars'
import { useIcsCopy } from '@/hooks/use-ics-copy'
import { ColourDialog } from '@/features/calendar/dialogs/colour-dialog'
import { ConnectDialog } from '@/features/calendar/dialogs/connect-dialog'
import { ImportDialog } from '@/features/calendar/dialogs/import-dialog'
import { RenameDialog } from '@/features/calendar/dialogs/rename-dialog'
import { SubscribeDialog } from '@/features/calendar/dialogs/subscribe-dialog'

// The event editor and the preferences dialog load when first opened, or once
// the page has settled, not with every page: the layout mounts both closed,
// and they bring the timezone picker (cmdk) and Radix select with them.
const editor = lazyPart(() => import('@/features/calendar/editor'))
const preferencesDialog = lazyPart(
  () => import('@/features/calendar/dialogs/preferences-dialog')
)

// Suppress the one-shot grant result on React StrictMode's double mount.
// Module scope, not the query itself: inside the shell's sandboxed iframe the
// replaceState below is dropped, so the query is still there on the second run.
const grantShown = new Set<string>()

// A linked or subscribed calendar is a copy of one held elsewhere: deleting it
// here unlinks it and leaves the original and its events alone.
function detached(calendar: Calendar) {
  return calendar.kind === 'linked' || calendar.kind === 'subscription'
}

// The calendar's name as a file name: the characters file systems refuse go,
// and a name with nothing left is saved under a generic one.
function filename(name: string) {
  const safe = name
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+|\.+$/g, '')
    .trim()
  return `${safe || 'calendar'}.ics`
}

export function CalendarsLayout() {
  const { t } = useLingui()
  const { isDesktop } = useScreenSize()
  const {
    ordered,
    isLoading,
    shown,
    toggle,
    only,
    date,
    setDate,
    listed,
    today,
    preferences,
    editing,
    setEditing,
  } = useCalendarContext()

  const [createOpen, setCreateOpen] = useState(false)
  const [subscribeOpen, setSubscribeOpen] = useState(false)
  // The Google account a consent just granted, which the wizard opens on.
  const [subscribeAccount, setSubscribeAccount] = useState<string | null>(null)
  const [preferencesOpen, setPreferencesOpen] = useState(false)

  usePreloadWhenIdle(editor)
  usePreloadWhenIdle(preferencesDialog)

  // Neither can open without its code. Each stays closed and says why, and
  // the next open asks again.
  const editorFailed = useCallback(() => {
    setEditing(null)
    toast.error(connectionErrorMessage())
  }, [setEditing])
  const loadedEditor = useLazyPart(editor, editing !== null, editorFailed)
  const preferencesFailed = useCallback(() => {
    setPreferencesOpen(false)
    toast.error(connectionErrorMessage())
  }, [])
  const loadedPreferences = useLazyPart(
    preferencesDialog,
    preferencesOpen,
    preferencesFailed
  )
  const [connectOpen, setConnectOpen] = useState(false)
  const [renaming, setRenaming] = useState<Calendar | null>(null)
  const [recolouring, setRecolouring] = useState<Calendar | null>(null)
  const [deleting, setDeleting] = useState<Calendar | null>(null)
  const [importing, setImporting] = useState<Calendar | null>(null)

  const createMutation = useCreateCalendarMutation()
  const deleteMutation = useDeleteCalendarMutation()
  const pollMutation = usePollCalendarMutation()
  const { copy, dialogs } = useIcsCopy()
  const navigate = useNavigate()
  // The calendar whose settings page is open, if one is.
  const { calendarId } = useParams({ strict: false }) as {
    calendarId?: string
  }

  const create = async (values: CreateEntityValues) => {
    await toastAction(
      createMutation.mutateAsync({
        name: values.name,
        colour: values.colour ?? '',
      }),
      {
        loading: t`Creating calendar...`,
        success: t`Calendar created`,
        error: (error) => getErrorMessage(error, t`Failed to create calendar`),
      }
    )
  }

  const confirmDelete = async () => {
    if (!deleting) return
    try {
      await toastAction(
        deleteMutation.mutateAsync(deleting.id),
        detached(deleting)
          ? {
              loading: t`Removing calendar...`,
              success: t`Calendar removed`,
              error: (error) =>
                getErrorMessage(error, t`Failed to remove calendar`),
            }
          : {
              loading: t`Deleting calendar...`,
              success: t`Calendar deleted`,
              error: (error) =>
                getErrorMessage(error, t`Failed to delete calendar`),
            }
      )
      // Its settings page has nothing left to show, so go to the calendar.
      if (deleting.fingerprint === calendarId) void navigate({ to: '/' })
      setDeleting(null)
    } catch {
      // toastAction already showed error
    }
  }

  const poll = async (calendar: Calendar) => {
    try {
      await toastAction(pollMutation.mutateAsync(calendar.id), {
        loading: t`Checking for changes...`,
        success: t`Calendar up to date`,
        error: (error) =>
          getErrorMessage(error, t`Failed to check the calendar`),
      })
    } catch {
      // toastAction already showed error
    }
  }

  // A linked calendar's poll is a two-way sync rather than a fetch, so it is
  // named for what it does.
  const sync = async (calendar: Calendar) => {
    try {
      await toastAction(pollMutation.mutateAsync(calendar.id), {
        loading: t`Syncing...`,
        success: t`Calendar synced`,
        error: (error) =>
          getErrorMessage(error, t`Failed to sync the calendar`),
      })
    } catch {
      // toastAction already showed error
    }
  }

  // Saved through the shell: inside its sandboxed iframe a download started
  // from the page itself is dropped without a word.
  const download = async (calendar: Calendar) => {
    const save = async () => {
      const text = await calendarsApi.export(calendar.id)
      const blob = new Blob([text], { type: 'text/calendar' })
      if (!(await shellSaveBlob(blob, filename(calendar.name)))) {
        throw new Error(t`Failed to export calendar`)
      }
    }
    try {
      await toastAction(save(), {
        loading: t`Exporting calendar...`,
        success: t`Calendar exported`,
        error: (error) => getErrorMessage(error, t`Failed to export calendar`),
      })
    } catch {
      // toastAction already showed error
    }
  }

  // The provider's consent returns the browser here with the account it
  // granted, which opens the dialog at that account's calendars. The query is
  // dropped either way so a reload does not repeat it.
  useEffect(() => {
    const key = window.location.search
    if (grantShown.has(key)) return
    const params = new URLSearchParams(key)
    const granted = params.get('granted')
    const failed = params.get('grant_error')
    if (!granted && !failed) return
    grantShown.add(key)
    if (granted === 'calendar') {
      setSubscribeAccount(params.get('account'))
      setSubscribeOpen(true)
    }
    params.delete('granted')
    params.delete('account')
    params.delete('grant_error')
    const query = params.toString()
    window.history.replaceState(
      null,
      '',
      window.location.pathname +
        (query ? `?${query}` : '') +
        window.location.hash
    )
    // Deferred a tick: the toaster subscribes in a sibling effect, and a
    // message published before it has is dropped.
    if (failed) {
      setTimeout(() => toast.error(t`Calendar access was not granted`), 0)
    }
  }, [t])

  const sidebarData: SidebarData = useMemo(() => {
    const rows: NavItem[] = ordered.map((calendar) => {
      const checked = shown(calendar.id)
      const menu: NavMenuItem[] = []
      // Any calendar can be exported; only one the user writes to imported.
      const transfer: NavMenuItem[] = []
      if (!calendar.readonly) {
        transfer.push({
          title: t`Import`,
          icon: Upload,
          onClick: () => setImporting(calendar),
        })
      }
      transfer.push({
        title: t`Export`,
        icon: Download,
        onClick: () => void download(calendar),
      })
      if (calendar.kind === 'birthdays') {
        // Derived from the contacts, so it has no name of its own to change
        // and cannot be deleted; shown alone and shared like any other.
        menu.push(
          { title: t`Only this`, icon: Eye, onClick: () => only(calendar.id) },
          {
            title: t`Colour`,
            icon: Palette,
            onClick: () => setRecolouring(calendar),
          },
          {
            title: t`Copy calendar address`,
            icon: Copy,
            onClick: () => void copy(calendar.id),
          },
          ...transfer
        )
      } else {
        menu.push(
          { title: t`Only this`, icon: Eye, onClick: () => only(calendar.id) },
          {
            title: t`Rename`,
            icon: Pencil,
            onClick: () => setRenaming(calendar),
          },
          {
            title: t`Colour`,
            icon: Palette,
            onClick: () => setRecolouring(calendar),
          }
        )
        if (calendar.kind === 'subscription') {
          menu.push({
            title: t`Poll now`,
            icon: RefreshCw,
            onClick: () => void poll(calendar),
          })
        } else if (calendar.kind === 'linked') {
          menu.push({
            title: t`Sync now`,
            icon: RefreshCw,
            onClick: () => void sync(calendar),
          })
        }
        menu.push(
          {
            title: t`Copy calendar address`,
            icon: Copy,
            onClick: () => void copy(calendar.id),
          },
          ...transfer,
          {
            title: t`Settings`,
            icon: Settings2,
            onClick: () =>
              void navigate({
                to: '/$calendarId',
                params: { calendarId: calendar.fingerprint },
              }),
          }
        )
        if (!calendar.default) {
          menu.push({
            title: detached(calendar) ? t`Remove` : t`Delete`,
            icon: Trash2,
            destructive: true,
            onClick: () => setDeleting(calendar),
          })
        }
      }
      return {
        id: calendar.id,
        title: calendar.name,
        icon: colourCheckbox(calendar.colour, checked),
        checked,
        // A subscription or linked calendar whose last fetch failed; its
        // settings page says why.
        endIcon: calendar.failure ? CircleAlert : undefined,
        endIconClassName: calendar.failure
          ? 'text-destructive opacity-100'
          : undefined,
        onClick: () => toggle(calendar.id),
        // An event dragged from the views lands here to move to this calendar.
        drop: calendar.readonly ? undefined : calendar.id,
        menu,
      }
    })

    return {
      navGroups: [
        {
          title: t`Calendars`,
          animateList: true,
          items: [
            ...rows,
            {
              id: 'create-calendar',
              title: t`Create calendar`,
              icon: Plus,
              onClick: () => setCreateOpen(true),
            },
            {
              id: 'subscribe-calendar',
              title: t`Subscribe to calendar`,
              icon: Rss,
              onClick: () => {
                setSubscribeAccount(null)
                setSubscribeOpen(true)
              },
            },
            {
              id: 'connect-device',
              title: t`Connected devices`,
              icon: Smartphone,
              onClick: () => setConnectOpen(true),
            },
            {
              id: 'preferences',
              title: t`Preferences`,
              icon: Settings,
              onClick: () => setPreferencesOpen(true),
            },
          ],
        },
      ],
    }
    // `poll`, `sync`, `copy` and `download` are recreated every render; the menu entries
    // only call them, so they are deliberately not dependencies.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ordered, shown, toggle, only, t])

  return (
    <>
      <AuthenticatedLayout
        sidebarData={sidebarData}
        isLoadingSidebar={isLoading && ordered.length === 0}
        sidebarHeader={
          isDesktop ? (
            <div className='pt-3'>
              {/* On the day the list has scrolled to, as its title is. */}
              <MiniMonth
                selected={listed ?? date}
                chosen={listed ?? date}
                today={today}
                weekNumbers={preferences.week.numbers}
                onSelect={setDate}
              />
            </div>
          ) : undefined
        }
      />

      <CreateEntityDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        hideTrigger
        icon={CalendarDays}
        title={t`Create calendar`}
        submitLabel={t`Create calendar`}
        maximum={100}
        showDescription={false}
        showColour
        onSubmit={create}
        isPending={createMutation.isPending}
      />

      <SubscribeDialog
        open={subscribeOpen}
        onOpenChange={setSubscribeOpen}
        account={subscribeAccount}
      />

      <RenameDialog calendar={renaming} onClose={() => setRenaming(null)} />

      <ColourDialog
        calendar={recolouring}
        onClose={() => setRecolouring(null)}
      />

      <ImportDialog calendar={importing} onClose={() => setImporting(null)} />

      {loadedPreferences ? (
        <loadedPreferences.PreferencesDialog
          open={preferencesOpen}
          onOpenChange={setPreferencesOpen}
        />
      ) : (
        // Its code is still on its way: the dialog shows at once, waiting,
        // so the press is answered.
        <ResponsiveDialog
          open={preferencesOpen}
          onOpenChange={setPreferencesOpen}
        >
          <ResponsiveDialogContent className='sm:max-w-[520px]'>
            <ResponsiveDialogHeader>
              <ResponsiveDialogTitle>
                <Trans>Preferences</Trans>
              </ResponsiveDialogTitle>
            </ResponsiveDialogHeader>
            <div className='flex justify-center py-8' aria-busy>
              <Loader2 className='text-muted-foreground size-6 animate-spin' />
            </div>
          </ResponsiveDialogContent>
        </ResponsiveDialog>
      )}

      <ConnectDialog open={connectOpen} onOpenChange={setConnectOpen} />

      {loadedEditor ? (
        <loadedEditor.EventEditor />
      ) : (
        // The same: the panel opens waiting while the editor's code arrives.
        <SidePanel
          open={editing !== null}
          onOpenChange={(next) => {
            if (!next) setEditing(null)
          }}
          size='xl'
          dismissOnOutsideClick
        >
          <SidePanelHeader>
            <SidePanelTitle>
              {editing?.mode === 'create' ? t`New event` : t`Edit event`}
            </SidePanelTitle>
          </SidePanelHeader>
          <SidePanelBody>
            <div className='flex justify-center py-8' aria-busy>
              <Loader2 className='text-muted-foreground size-6 animate-spin' />
            </div>
          </SidePanelBody>
        </SidePanel>
      )}

      {dialogs}

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null)
        }}
        title={
          deleting && detached(deleting)
            ? t`Remove calendar`
            : t`Delete calendar`
        }
        desc={
          deleting && detached(deleting) ? (
            <>
              <Trans>
                Remove{' '}
                <span className='text-foreground font-semibold'>
                  {deleting.name}
                </span>{' '}
                from Mochi?
              </Trans>{' '}
              <Trans>Its events stay in the original calendar.</Trans>
            </>
          ) : (
            <Trans>
              Delete{' '}
              <span className='text-foreground font-semibold'>
                {deleting?.name ?? ''}
              </span>{' '}
              and every event on it?
            </Trans>
          )
        }
        confirmText={
          deleting && detached(deleting) ? (
            <Trans>Remove</Trans>
          ) : (
            <Trans>Delete</Trans>
          )
        }
        icon={<Trash2 className='size-4' />}
        destructive
        handleConfirm={confirmDelete}
        isLoading={deleteMutation.isPending}
      />
    </>
  )
}
