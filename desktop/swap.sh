#!/bin/zsh -f
# build/new의 앱을 dist의 앱과 바꾼다. 앱이 켜져 있으면 꺼질 때까지 뒤에서 기다린다. (build.sh가 부른다)
D="$1/dist/Local AX Hub.app"; N="$1/build/new/Local AX Hub.app"
on() { ps axo command | grep -v grep | grep -qF "$D/Contents/MacOS/" }
if on && [[ $2 != wait ]]; then
  nohup /usr/bin/perl -e 'use POSIX; exit if fork; setsid; exec @ARGV' /bin/zsh -f "${0:A}" "$1" wait >/dev/null 2>&1 </dev/null
  echo "앱이 켜져 있습니다. Command+Q로 끄면 바뀝니다. 그다음 다시 켜세요."
  exit 0
fi
while on; do sleep 0.3; done
[[ -d $N ]] || exit 1
old="$1/build/이전 앱 $(date +%m%d-%H%M%S).app"
mkdir -p "$1/dist"
if [[ -d $D ]]; then mv "$D" "$old" || exit 1; fi
if mv "$N" "$D"; then
  echo "바꿈 $(date)" | tee -a "$1/build/swap.log"
  [[ -d $old ]] && mv "$old" ~/.Trash/   # 못 옮기면 build 폴더에 남는다
else
  [[ -d $old ]] && mv "$old" "$D"
  exit 1
fi
