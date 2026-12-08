# Date picker on phones (2026-11-24)

User request: the computer calendar is fine, but on phones it should become a pull-up sheet like the others, designed the way iOS and Android do it and easy to use with a thumb, without losing any feature.

## Design

The design follows the patterns phone users already know:
- **Android:** Material 3's modal date-range picker, with months scrolling vertically under a fixed weekday row and the selected range as a band.
- **iOS:** the range sheets common in iOS apps (bottom sheet, drag handle, a sticky Apply).

| Part | Phone sheet | Why |
|---|---|---|
| Container | Bottom sheet over a dimmed backdrop, up to 680 px or 92% of the screen, 16 px top corners, drag handle, title "Date", round Close | The same pull-up as our other sheets. The thumb reaches it, and the page stays visible above it |
| Condition | On · Before · After · Between, as a full-width underline tab bar matching the desktop picker | Familiar and uncluttered, without losing any mode |
| Quick ranges | Today, Yesterday, 7 days, 30 days, This month, Last month, This year, everywhere, as borderless soft chips that scroll horizontally with edge fade | Clean one-tap presets matching desktop |
| Month & year buttons | Each sticky month header centers two separate buttons (`[ Month ▾ ]` and `[ Year ▾ ]`, soft fill, subtle border, downward caret) right above its days, with a `Today` jump button on the right for older months | Unmistakably clickable and directly mirrors desktop without repeating month/year twice |
| Calendar | One fixed weekday row, then months stacked in a vertical scroll ending at the current month. Older months load as you scroll up (back to the earliest available month, or June 2005). Each month's header sticks while its days are on screen | Scrolling replaces the small arrows, as Android's range picker does. A history filter mostly looks back, so the list ends at today |
| Jump choosers | Tapping `[ Month ▾ ]` opens the month grid directly; tapping `[ Year ▾ ]` opens the year grid, then the month grid. Both views share `Year` / `Month` underline tabs, rounded-square tiles, disabled future months, and Back | Years or months back in one or two taps, with clear button affordances |
| Days | Touch targets of 44 px, down to 32 px on screens too short for a whole month at that size, with rounded-square selectors (`8 px` radius) matching desktop: solid accent endpoints, individual faded rounded-square range boxes, a crisp accent ring on today, dimmed unavailable days, and saved-message dots | Touch size, while staying visually consistent with the desktop calendar |
| Footer | Clean single status line ("Choose a start date", "Oct 5 → select end", "Oct 5 → Oct 18"), then Clear and a full-width 44 px Apply | Uncluttered and always in the same place; Apply stays disabled until the choice is valid |
| Dismiss | Close, the backdrop or Escape, without applying | Choices apply only with Apply, as on computers |

Computers keep the existing popover.

## One calendar everywhere (2026-12-01)

User report: the calendar differs from place to place (chat, redaction and others), widths differ, and redaction's doesn't show a whole month on phones. From the code: one component, but each host changed it. Redaction set its own width (288 px) and a `max-height … !important` that also squeezed the phone sheet to at most 410 px, often far less. Chat rooms had four quick ranges, the rest seven. Profiles, archived communities and redaction each carried a copy of the colours, with two different accents. On profiles and archived communities **Clear** set June 2005 to today instead of removing the filter, and reopening lost On and Before. The calendar never opened upwards, so near the bottom of the window it was cut short. The sheet was not in the browser's top layer, so a parent could trap or cover it.

| | Case | Expected |
|---|---|---|
| C1 | Width on a computer | The chat's, 248 px, in every place. Only floating chat, which is narrower itself, uses 232 px |
| C2 | Quick ranges | The same seven in every place, on one strip that scrolls sideways |
| C3 | Colours, sizes, wording, buttons | From one place. Hosts add no calendar styles of their own |
| C4 | Where it opens | Below what opened it. Above, when that shows more of it. A whole month whenever the window has room |
| C5 | Clear | Removes the date filter, everywhere |
| C6 | Reopening | Shows the condition that was applied: one day as On, an open start as Before, else Between |
| C7 | Phone sheet | In the top layer: whole screen width, above any dialog, whatever the page around it does. The page behind doesn't scroll |
| C8 | Phone sheet height | Up to 680 px or 92 % of the screen. A whole month, six weeks included, fits from 560 px of height; days shrink from 44 to 32 px before anything is cut |
| C9 | Phone on its side | Also the sheet: conditions, ranges and buttons on the left, the month on the right |
| C10 | Outside tap, Escape, Close | As before. Focus returns to what opened it, unless another control was used |

## Transitions

| | Transition | Expected |
|---|---|---|
| D1 | Open on a phone | The sheet rises (0.2 s, none with reduced motion) and shows the month of the current choice, or the current month |
| D2 | Tap a start day, then an end day in another month | The band spans both months, and the footer shows the range |
| D3 | Scroll near the top | Six older months are added above without moving what's on screen |
| D4 | Tap a month title, then a year, then a month | That month is listed and scrolled to |
| D5 | Tap a quick range | It's selected and its month scrolls into view |
| D6 | Backdrop, Close or Escape | Closes, nothing applied, and focus returns to the button |

## Verification

- **Unit tests** (`tests/dom/date-picker.test.cjs`): sheet structure, every mode, the quick ranges, one weekday row, months ending today, a range across months applied from the footer, a jump via the year and month grids, and backdrop close without applying.
- **Live:** profile Sort & filter → Date → Custom at 412 px (phone emulation). The sheet was 412 × 640 px with 54 × 44 px days, the months ran to the current month, and today was highlighted.
- **One calendar, 2026-12-01 (offline page with a stand-in for Reddit's card, Chrome Dev, read by measurement):** redaction 248 px wide on a computer, as in chat, and over the dialog; opens upwards above a control near the bottom. A six-week month (August 2026) is wholly visible and reachable at 390×844, 412×915, 360×640, 360×560, 320×568, 844×390, 667×375 and 640×360. **Not run:** live Reddit, a real phone, Firefox for Android, landscape shorter than 360 px.
