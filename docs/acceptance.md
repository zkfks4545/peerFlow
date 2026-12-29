# PeerFlow 인수 검증 기록

2026-12-29 · Windows · Node 24.16.0 · Cerium 0.25.0 헤드리스 · Codex gpt-6.3-astra · Claude claude-sonnet-5-5

## 실환경 비교

동일한 단일 상품 SQLite 재고 차감 과제를 3회씩 풀었다. 회차마다 세 방식을 병행했고 회차 간 일부 시간도 겹쳤다. 총 9회 승인, 실행당 Claude 상한 4회. 소스 검토 후 scripts/inventory-check.mjs로 각 결과를 따로 실행했다. 재시도와 재접속, 갱신 직후 자식 프로세스 종료 후 복구, INSERT 실패 롤백, 같은 ID 동시 요청, 다른 ID 동시 요청을 각각 확인했다.

| 방식 | 초 (1·2·3회) | 중앙값 초 | Claude 호출 합계 | Claude 보고액 USD | 통과 |
|---|---|---:|---:|---:|---:|
| 단독 | 20.465 / 24.512 / 23.555 | 23.555 | 0 | 0 | 15/15 |
| 계층형 | 70.705 / 79.863 / 72.279 | 72.279 | 3 | 0.1831215 | 15/15 |
| PeerFlow Build | 153.589 / 158.152 / 162.172 | 158.152 | 9 | 0.4997471 | 15/15 |

Claude CLI의 UsageReported 합계는 USD 0.6828686이다. 실제 청구액과 Codex 비용은 불명이다. 원본은 로컬 .peerflow/runs/mvp-dec29/round-{1,2,3}.json에 연결된 실행 폴더의 summary.json 및 events.json이다. 각 실행 폴더에서 inventory.mjs를 확인할 수 있다. Build 3회 모두 명세 v1에 대한 Claude의 승인, 작업 예약, 구현물 제출, Claude의 정적 검토 근거, verified, COMPLETED를 확인했다. DB 실행 시험은 각 협업 종료 후 별도로 수행했다. 같은 과제에서 결과 차이를 보여주지 못했고 실행 시간은 PeerFlow가 가장 길었다. 장시간 잠금, 다양한 프로젝트, 상용 트래픽에 대한 근거는 부족하다.

## 인수 항목

| 번호 | 확인 내용 | 증거 |
|---|---|---|
| 01 | 두 실제 에이전트가 같은 세션에 기록 | Build 3회 review.sqlite |
| 02 | 최초 요청자 유지, 운영권 별도 관리 | review.test.ts, build.test.ts |
| 03 | 공통 목표·제약·인수 조건 공유 | stdio.test.ts, get_context |
| 04 | 독립 제출과 기한 전 비공개 | review.test.ts, stdio.test.ts |
| 05 | 반박, 조치 및 해결 근거 조회 | Build 2·3회 challenge, resolve_challenge |
| 06 | 미해결 이견과 자기 승인 거부 | review.test.ts |
| 07 | 구버전 승인 무효화, 두 버전 조회 | review.test.ts, get_context의 specVersion |
| 08 | 승인 후 작업 생성, 중복 예약과 범위 외 변경 차단 | build.test.ts의 Git 임시 저장소 |
| 09 | 자기 검증 거부 및 동료 증거 | build.test.ts와 실제 Build 3회 |
| 10 | 변경 작업·의존 작업 재검증, 무관한 검증 유지 | build.test.ts |
| 11 | 프로세스 재연결, 저장된 작업과 체크포인트 복원 | stdio.test.ts, build.test.ts |
| 12 | 버전 한도, 중복 요청, 예약 없는 호출 차단 | review.test.ts, cerium.test.ts |
| 13 | 실행별 초안 MD 0개 | stdio.test.ts 및 실행 폴더 |
| 14 | 만료 후 단일 인수와 예약 유지 | build.test.ts의 모의 시간 및 재연결 |
| 15 | 승인된 승계, 구 권한 거절, 불확실할 때 일시 정지 | build.test.ts의 모의 호스트 상태 |
| 16 | 완료·차단 보고 | build.test.ts, review.test.ts |
| 17 | Core에서 Cerium 직접 참조 0건 | packages/core 검색, 독립 테스트 |
| 18 | Mock의 두 MCP 프로세스와 SQLite 복구 및 실제 Build 경로 확인 | stdio.test.ts, build.test.ts, 실환경 기록 |

## 판정 범위

최종 타입 검사, 빌드, 자동화 테스트 23개와 오프라인 데모 통과. 세션 시간·재제출 상한, 작업 폴더 고정 및 최종 변경 재확인 보완은 9회 실험 뒤 자동화로 검사했다. 실환경은 단일 파일 제출 방식이다. 후속 실환경 확인 결과는 아래에 기록한다. 호스트 종료 여부는 담당자가 확인한 증거에 의존한다. 이번 결과는 해당 과제와 자동화 시나리오 범위에서만 유효하다.

## M7 추가 검증

- scripts/m7-recovery.mjs에서 Cerium 0.25.0 실제 헤드리스 호스트를 명세 확정 후 강제 종료했다. 새 호스트가 SQLite와 체크포인트를 읽어 epoch 2로 승계하고 한 번만 종료했다. 조기 승계, 중복 승계, 이전 운영자의 종료 요청은 모두 거절됐다. 시험 스크립트가 참여자 동작과 종료 확인을 담당했다.
- scripts/m7-worktrees.mjs에서 두 stdio 서버와 별도 Node 프로세스가 실제 Git Worktree에 각각 모듈을 작성했다. 서로 다른 ID로 교차 검증하고 통합 브랜치에 병합했다. 충돌 감지, 병합 전 종료 거부, 병합 후 변조 차단, 통합 계산과 정상 종료가 통과했다. 두 시험은 모델을 호출하지 않는다.
