# HUB-001 인수 기록

Windows · Cerium 0.25.0 데스크톱 · Codex CLI 0.180.0 · Claude Code 2.1.358

- 현재 PC 설치 및 update.cmd 재적용 성공. 두 제공자 등록과 stdio 연결 검사 성공. 임시 프로필에서 제거, 사용자 설정 보존, 충돌 거부 및 세션 격리 확인. 최종 타입 검사와 빌드, 27개 자동화 시험 통과.
- Settings → Projects에서 양쪽 peerflow MCP Connected, 스킬 On 확인. 시험 프로젝트에서 Claude MCP를 Off로 바꾸고 다시 Connected로 복원했다.
- 새 Work 두 개에서 자연어로 README 과제를 지정했다. 별도 프로젝트 DB 두 개에 codex와 claude가 참여했다. Build는 호출권 3개를 예약하고 sum.mjs를 작성했다. Claude가 검증한 뒤 COMPLETED가 됐고 별도 실행으로 sum(2,3) 값 5를 확인했다. Review는 호출권 2개를 예약하고 Claude 승인과 COMPLETED에 도달했다. 양쪽 모두 미해결 이견 0개다.
- 승인 범위는 Build와 Review 각 1회, 회당 Claude 최대 4회다. 예약 횟수는 로컬 SQLite 세션 기록 기준이다. 데스크톱의 실제 과금액과 내부 제공자 호출 수는 불명이다. 실제 대화 후 설치 검사와 자식 연결의 정책 확인을 보강하고 update.cmd를 검증했다. 실제 계정 제거 및 타 PC 검증은 수행하지 않았다.
