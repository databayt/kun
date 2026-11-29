#!/bin/bash
# wa-read.sh <school> <chat> "<since, school time YYYY-MM-DD HH:MM>" — print a school's WhatsApp chat since
# that moment, voice notes TRANSCRIBED inline, images listed with their file path. Read-only.
# <chat>: an alias from schools/<school>.json (admin | teachers | parents | owner) or a ZCHATSESSION number.
# Voice transcripts are cached in ~/.cache/support/<school>/voice (outside the repo; they are message content).
# Example: wa-read.sh alabidae parents "2026-11-25 16:00"
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"; . "$HERE/lib.sh"
if [ $# -lt 2 ] || [ "${1:-}" = "-h" ] || [ "${1:-}" = "--help" ]; then sed -n 2,8p "$0"; exit 2; fi
SCHOOL="$1"; CH="$2"; SINCE="${3:-$(date '+%Y-%m-%d 00:00')}"
[ -f "$HERE/schools/$SCHOOL.json" ] || { echo "unknown school: $SCHOOL (no schools/$SCHOOL.json)" >&2; exit 2; }
if [[ "$CH" =~ ^[0-9]+$ ]]; then C="$CH"; else C="$(cfg "$SCHOOL" "c.chats['$CH']")"; fi
[[ "$C" =~ ^[0-9]+$ ]] || { echo "unknown chat alias: $CH" >&2; exit 2; }
W="$HOME/Library/Group Containers/group.net.whatsapp.WhatsApp.shared"; OUT="$HOME/.cache/support/$SCHOOL/voice"; mkdir -p "$OUT"
# school time = this Mac's time (CAT, UTC+2); WhatsApp stores seconds since 2001-01-01 UTC
T0=$(( $(date -j -f '%Y-%m-%d %H:%M' "$SINCE" +%s) - 978307200 ))
sqlite3 -separator $'\x1f' "file:$W/ChatStorage.sqlite?mode=ro" "
select m.Z_PK, datetime(m.ZMESSAGEDATE+978307200,'unixepoch','localtime'), case m.ZISFROMME when 1 then 'US' else coalesce(nullif(m.ZPUSHNAME,''),'member') end,
 m.ZMESSAGETYPE, replace(coalesce(m.ZTEXT,''),char(10),' '), coalesce(mi.ZMEDIALOCALPATH,'')
from ZWAMESSAGE m left join ZWAMEDIAITEM mi on mi.ZMESSAGE=m.Z_PK
where m.ZCHATSESSION=$C and m.ZMESSAGEDATE >= $T0 order by m.ZMESSAGEDATE;" |
while IFS=$'\x1f' read -r id at who type text media; do
  case "$who" in US) who="US (Abdout)";; *) who="member";; esac
  case "$type" in
    0) echo "[$at] $who: $text";;
    3) f="$OUT/$id.txt"
       if [ ! -s "$f" ] && [ -n "$media" ]; then
         ffmpeg -loglevel error -y -i "$W/Message/$media" -ar 16000 -ac 1 "$OUT/$id.wav" </dev/null &&
         mlx_whisper "$OUT/$id.wav" --language ar --model mlx-community/whisper-large-v3-turbo --output-format txt --output-dir "$OUT" >/dev/null 2>&1 </dev/null
       fi
       [ -s "$f" ] && echo "[$at] $who: (voice note) $(tr "\n" " " < "$f")" || echo "[$at] $who: (voice note — not downloaded on this Mac; open it in WhatsApp once, then re-run)";;
    1) echo "[$at] $who: (image) $W/Message/$media";;
    2) echo "[$at] $who: (video) $W/Message/$media";;
    15) ;;  # sticker
    *) [ -n "$text" ] && echo "[$at] $who: $text";;
  esac
done
