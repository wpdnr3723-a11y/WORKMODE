#!/usr/bin/env bash
# Codex로 변경사항 검토. 사용: scripts/codex-review.sh [기준 브랜치/커밋, 기본 HEAD~1]
# OPENAI_API_KEY가 필요하다 (클라우드 세션에서는 네트워크 프록시가 넣어주므로 자리표시 값이면 된다).
set -euo pipefail
BASE="${1:-HEAD~1}"
export OPENAI_API_KEY="${OPENAI_API_KEY:-proxy-injected}"
OUT="${REVIEW_OUT:-codex-review.md}"
codex exec --sandbox read-only --skip-git-repo-check -o "$OUT" "$(cat <<PROMPT
이 저장소는 인천 지역 전세사기 예방 앱(Next.js 웹 + Capacitor 모바일)이다.
\`git diff $BASE\` 로 바뀐 부분을 중심으로 검토하고, 한국어로 답하라.
1. 버그: 계산 오류(전세가율·부채비율·경매 손실·HUG 한도), 날짜·시간대, 저장/불러오기, 모바일(Capacitor) 동작
2. 사용자를 잘못 안심시킬 수 있는 문구나 판정
3. 보안: 인증키 노출, CORS, 개인정보 저장
4. 빠진 기능이나 체크 항목 (전세사기 예방 관점)
각 지적은 파일:줄, 문제, 실제로 일어나는 상황, 고칠 방법 순서로. 확실하지 않으면 '추정'이라고 표시.
PROMPT
)"
echo "검토 결과: $OUT"
