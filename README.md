# PeerFlow 0.1 · 2인 Review와 Build

두 참여자가 독립 제안과 반박을 거쳐 명세를 확정하고 구현 결과를 교차 검토하는 로컬 MCP 서버다. [프로젝트 요구사항](project.md) · [개발 계획](DEVELOPMENT_PLAN.md)

## Cerium에서 한 번에 설치하기

Windows에서 Cerium, Git, Node.js 24.11 이상과 로그인된 Codex·Claude CLI를 준비한다. 이 폴더의 **install.cmd**를 실행한다. 기존 프로필은 로컬 %LOCALAPPDATA%\\PeerFlow\\backups에 백업된다. 백업에는 개인 설정이 포함되므로 공유하지 않는다. 설치 폴더는 그대로 유지한다. Cerium 위치가 다르면 PEERFLOW_CERIUM_EXE에 실행 파일 경로를 설정한다.

### Codex와 Antigravity(agy) 함께 쓰기

Windows에서 로그인된 agy CLI를 준비한다. 기존 사용자는 최신 코드를 받은 뒤 **update.cmd**를 실행한다. 설치와 업데이트는 사용자 폴더의 `.gemini/config/mcp_config.json`에 **peerflow**를 등록하고 `.gemini/config/skills/peerflow/SKILL.md`를 설치한다. `agy mcp list`에서 peerflow가 enabled인지 확인한다. 이 설정은 다른 agy 세션에도 적용된다. Antigravity는 사용자 MCP를 항상 불러오므로 전용 프로필에서 PeerFlow만 사용한다.

Cerium에서 새 Work를 열고 Codex를 선택해 “PeerFlow로 agy랑 같이 재고 차감 모듈을 구현해줘”라고 요청한다. Codex가 `start_peerflow(peer="agy")`로 세션을 열고 Gemini 검토자가 같은 프로젝트에 참여한다. 모델 선택과 개별 도구 사용 권한 확인이 나타날 수 있다. 상대를 생략한 Codex 요청은 Claude를 기본으로 쓴다.

**uninstall.cmd**는 설치 프로그램이 관리하는 세 제공자의 등록과 스킬을 제거한다. 다른 MCP와 세션 DB, 백업은 유지한다. 기존 동명 등록이나 직접 수정한 관리 항목이 발견되면 해당 프로필을 보존하고 중단한다.

### Claude와 함께 쓰기

1. Cerium의 Settings → Projects에서 프로젝트를 선택한다. MCP servers와 Skills에서 peerflow를 확인한다. MCP는 프로젝트별, Codex 스킬은 전체, Claude 스킬은 프로젝트별로 전환된다.
2. 새 Work에서 Codex를 선택한다. 예를 들어 “PeerFlow로 Claude랑 같이 개발해줘. README의 과제를 구현해줘.” 또는 “PeerFlow로 Claude와 이 설계를 Review해줘.”라고 입력한다.
3. 두 제공자는 Git 루트별로 세션을 공유한다. Git이 없으면 실행 폴더별로 분리되고 실제 Git 변경 검사는 생략된다. Claude 자식은 외부 서버 일괄 연결을 끄고 설치된 전용 클라이언트를 사용할 수 있다. 일반 권한 확인이 나타날 수 있다. 사용량 한도는 요청에 명시한다. 데스크톱에서는 에이전트가 호출권을 예약하는 방식이다.

업데이트는 새 버전의 소스를 받은 뒤 **update.cmd**로 재빌드하고 등록을 갱신한다. **uninstall.cmd**는 관리하는 등록과 스킬을 제거하고 백업과 프로젝트 DB를 보존한다. 기존 동명 항목 또는 직접 편집한 관리 항목과 충돌하면 설치가 중단된다. 변경 뒤 새 Work를 연다. [실환경 확인 기록](specs/HUB-001/acceptance.md)

## 새 PC에서 시작하기

Git과 Node.js 24.11 이상을 준비한다. npm이 포함된 Node.js 또는 `package.json`에 지정된 버전의 pnpm이 필요하다. 처음 설치할 때는 패키지 다운로드를 위한 인터넷 연결이 필요하다.

```sh
git clone https://github.com/zkfks4545/peerFlow.git
cd peerFlow
node scripts/setup.mjs
```

**Windows에서는 복제한 폴더에서 `setup.cmd`를 더블클릭**해도 된다. 설치부터 시연까지 한 번에 실행하려면 Windows는 `demo.cmd`, 공통 명령은 `node scripts/setup.mjs --demo`다. 일반 설치와 데모는 모델을 호출하지 않는다.

설치 스크립트는 지정된 pnpm이 없으면 npm으로 `.peerflow/tools/`에 설치한다. 이후 잠금 파일에 고정된 의존성과 개발 도구를 복원하고 타입 검사, 빌드, 테스트를 실행한다. Git에서 제외한 파일은 다음과 같이 관리한다.

| 경로 | 다른 PC에서의 처리 |
|---|---|
| `node_modules/`, `dist/` | 현재 운영체제에 맞게 설치하고 TypeScript에서 다시 빌드한다. |
| `.peerflow/generated/` | 현재 PC의 경로로 Codex용 `codex.toml`과 Claude용 `claude.json` 등록 예시를 다시 쓴다. 사용자 설정은 자동 변경하지 않는다. |
| SQLite, 로그, 환경변수, 인증 정보 | 다른 PC로 복사하지 않는다. DB는 서버를 처음 실행할 때 새로 생성된다. 기존 세션 이전은 별도 작업이다. 실제 계정은 각 CLI에서 로그인한다. |

### 후속 개발

`git pull --ff-only` 뒤 또는 폴더를 옮긴 뒤 `node scripts/setup.mjs`를 다시 실행한다. 아래 명령은 npm 또는 pnpm으로 실행할 수 있다. 패키지 버전 변경에는 지정된 pnpm을 사용하고 `pnpm-lock.yaml`도 함께 커밋한다.

```sh
npm run dev     # TypeScript 변경 감지 및 자동 빌드
npm run check   # 타입 검사
npm test        # 빌드와 전체 테스트
npm run demo    # 빌드와 오프라인 시연
```

실행 중인 MCP 서버에는 재빌드 후 다시 연결한다. 자동 생성한 예시 파일은 다음 설치 시 다시 쓰므로 필요한 설정은 별도 프로필에 반영한다.

## 데모 시나리오

Git Worktree 두 개와 MCP 서버 두 개를 임시로 생성하고 종료 시 시험 폴더를 정리한다.

1. A가 재고 차감 계획을 제출한다. B에게는 공통 목표와 제출 상태만 보인다.
2. B가 독립 계획을 제출하면 두 초안이 공개된다. B가 동일 요청 ID를 재전송할 때의 오류를 지적한다.
3. A가 수정 명세를 제출한다. B의 해결 확인 전 확정 시도와 A의 자기 승인은 거부된다.
4. B가 재접속해 검토를 마치면 A가 명세 v1을 확정하고 Review 결과를 보고한다.

## 연결 확인

| 명령 | 검증 범위 |
|---|---|
| `pnpm test` | 상태 전이, 권한, 승인·버전, 만료, 중복 요청, 동시 쓰기, 재시작, 초안 노출 여부를 확인한다. |
| `pnpm run probe:clients` | 설치된 Codex와 Claude Code를 임시 설정으로 실행한다. Codex가 생성한 세션의 목표와 제출 건수를 Claude Code가 읽는다. 외부 MCP 허용 유무도 비교한다. |
| `pnpm run probe:cerium <소스경로>` | 공식 Cerium 0.25.0의 오케스트레이터와 테스트용 제공자로 승인 대기, 중단, 후속 호출을 재현한다. 해당 버전의 MCP 설정 변환 결과로 위 CLI 연결 시험도 수행한다. |
| `pnpm run config inventory` | 현재 경로에 맞춘 두 제공자용 MCP 등록 예시를 출력한다. 사용자 설정 파일에 쓰지 않는다. |

검증 환경은 Windows, Node.js 24.24.0, pnpm 11.25.0, Codex CLI 0.180.0, Claude Code 2.1.358, Cerium 0.25.0이다. 두 CLI가 각각 도구 15개를 인식했다.

### Cerium 연동 개발자용 선택 설치

일반 개발에는 Cerium이 필요 없다. 아래 시험에는 Cerium 0.25.0의 라이브러리와 Codex·Claude Code CLI가 필요하다. Windows 기본 설치 경로 외에는 환경변수 `PEERFLOW_CERIUM_APP`에 Cerium의 `resources/app` 절대 경로를 지정한다.

```sh
node scripts/setup.mjs --cerium        # 지정된 공식 소스를 .peerflow/에 내려받고 커밋 확인
node scripts/cerium-probe.mjs          # 모의 제공자와 실제 CLI 연결 확인
node scripts/cerium-live.mjs           # 실험 환경 점검만 실행
node scripts/cerium-live.mjs --models  # 계정에 제공되는 모델 확인
```

**실제 협업 실험은 계정 사용량을 소모한다.** 두 CLI에 로그인한 뒤 `node scripts/cerium-live.mjs --run`을 명시적으로 실행한다. 모델은 `PEERFLOW_CODEX_MODEL`, `PEERFLOW_CLAUDE_MODEL`로 바꿀 수 있다. 실행 기록과 평문 DB는 `.peerflow/runs/`에 남는다. 개인 정보나 실제 업무 데이터를 시험에 입력하지 않는다.

이 실험은 Cerium의 오케스트레이터와 두 모델 어댑터를 화면 없이 실행한다. 읽기 전용 채팅 세션에 PeerFlow만 별도로 주입하고 기존 외부 MCP 설정을 불러오지 않는다. 두 에이전트가 독립적인 제안을 제출한 뒤 초안 이견 유무와 관계없이 시험용 명세 1판에만 결함을 넣어 동료가 발견하는지 확인한다. 실행 후 `summary.json`, `events.json`과 명세를 함께 확인한다. 검토 완료 상태만으로 결함 발견을 판정하지 않는다.

시험 기준 소스는 [Cerium v0.25.0의 세션 구성](https://github.com/CeriumHQ/cerium/blob/1d86e2fd89436819fc0038fae7514350da2af9a7/packages/orchestrator/src/agentSessions.ts#L217-L221), [Codex 설정 변환](https://github.com/CeriumHQ/cerium/blob/1d86e2fd89436819fc0038fae7514350da2af9a7/packages/adapters/codex/src/config.ts#L185-L212), [Claude 설정 변환](https://github.com/CeriumHQ/cerium/blob/1d86e2fd89436819fc0038fae7514350da2af9a7/packages/adapters/claude/src/session.ts#L90-L94)이다.

## Cerium에서 실제 Review를 시도할 때

1. `pnpm run config inventory`가 출력한 설정 중 각 제공자에 맞는 항목을 시험용 프로필에 등록한다. 기존 설정 파일은 유지한다. 두 프로필은 같은 절대 DB 경로를 쓰고 각각 `--actor codex`, `--actor claude`로 실행한다. 하나의 프로필에 두 신원을 함께 등록하지 않는다.
2. Cerium에서 [협업 지침](skills/peerflow/SKILL.md)을 두 참여자에게 제공한다. `spawn_agent`에서 외부 MCP를 허용하면 다른 등록 서버도 함께 로드될 수 있으므로 시험 프로필의 서버 목록을 확인한다. 최초 연결은 해당 제공자의 도구 목록에서 `peerflow`가 보이는지 점검한다.
3. Codex가 발의자인 경우 아래 요청을 시험한다. 세션 ID는 실행마다 새로 지정한다.

> PeerFlow Review로 재고 차감 명세를 작성해. 세션은 inventory-001, 참여자는 claude야. 초기 재고가 1개일 때 동일 요청 ID 재시도는 처음 성공한 응답을 반환하고 다른 ID로 추가 요청하면 실패해야 해. 명세 수정은 최대 2회, 추가 에이전트 호출은 최대 4회야. 각자 독립 제안 후 반례를 검토하고 최종 명세와 미해결 문제를 보고해. 코드를 수정하지 마.

4. 양쪽의 `get_context` 응답에서 `actor`는 서로 다르고 목표가 일치해야 한다. 한쪽이 먼저 제출한 후 상대가 제출하기 전에는 `proposals`가 없어야 한다. Cerium의 자식 결과 텍스트에도 초안 대신 접수 여부만 남기는지 확인한다.
5. 한쪽이 상대방 대신 승인하거나 명세 작성자가 자기 명세를 단독 승인할 수 없어야 한다. 사용자 결정이 필요한 경우 잔여 쟁점과 비용을 보고한다. 실제 모델 호출에는 해당 제공자의 사용량이 적용된다.

## 프로토콜과 제한

- `convene`의 발신자가 발의자다. `join_session`으로 초대된 상대가 참여한다. 모든 변경 요청에는 같은 세션과 참여자 안에서 고유한 `requestId`를 사용한다. 재전송에는 같은 ID와 같은 입력을 사용한다.
- `propose`는 1인 1회다. 두 명이 제출하거나 기한이 지나면 다음 접근 시 공개된다. 미제출을 승인으로 간주하지 않는다. `get_session`과 `get_changes`는 상태와 이벤트만 전달한다.
- `challenge` → `revise` → `resolve_challenge` → `approve` → `commit_spec` → `finalize`로 검토한다. 이견이 없으면 반박·해결 단계를 생략할 수 있다. `get_context`의 `specVersion`으로 이전 명세를 읽는다. 새 버전 발행 시 전체 명세를 재검토한다. 각 제기자는 myPendingChallengeIds에 있는 모든 등급의 쟁점을 재검토하고 수정이 확인된 각 ID에 현재 버전으로 resolve_challenge를 호출한다. pendingChallengeIds가 비어야 승인과 확정이 가능하다.
- `get_budget`은 명세 버전 수와 `reserve_call`로 예약한 호출 수를 센다. 기본값은 2회와 8회다. Cerium이 PeerFlow를 통하지 않고 실행한 호출이나 실제 토큰 사용량은 통제하지 않는다.
- `report_blocker`는 현재 세션을 차단한다. 복구 가능한 중단에는 pause_session을 쓴다. SQLite 재연결 시 기존 명세, 검토 이력, 미완료 상태를 다시 읽을 수 있다.
- 서버 인자에 고정한 참여자 ID는 같은 PC에서 프로세스를 직접 실행하거나 DB를 읽을 수 있는 사용자를 격리하지 않는다. 초안 비공개는 PeerFlow 도구 응답 범위에서 보장한다. 초안은 로컬 SQLite에 평문으로 보존된다. 알려진 일부 인증값 형식만 차단하므로 비밀정보는 입력하지 않는다.
## Build와 복구

- convene에서 mode를 Build로 지정한다. revise의 tasks 배열에 id, description, paths(상대 파일명), dependsOn을 의존 순서대로 넣는다. commit_spec으로 작업을 생성한다. list_tasks → claim_task → reserve_scope → submit_result → 다른 참여자의 submit_evidence와 review_result → finalize 순으로 진행한다. 반려 시 수정하고 새 revision을 검증한다.
- 실제 파일 비교는 양쪽 MCP 서버에 같은 --root <Git 루트 절대 경로>를 전달한다. 별도 DB를 쓰고 다른 수정이 없는 전용 작업 폴더에서 진행한다. 예약 전후에 추적 파일과 무시되지 않은 새 파일의 내용을 비교한다. 동시 편집으로 다른 변경이 섞이면 제출이 거절될 수 있다. --root 생략 시 신고된 경로와 제출 자료로 검토한다.
- 같은 저장소의 여러 Worktree를 사용하면 모든 서버에 --worktrees와 각자의 --root를 지정한다. 세션을 생성한 통합 루트에서 최종 확정한다. 검토자는 제출자의 Worktree에 자신의 ID로 연결해 파일을 확인한다. 승인된 변경을 통합 루트에 병합하고 테스트한 뒤 finalize한다. 충돌, 누락된 변경 및 승인 후 수정은 거절된다. 전용 작업 폴더와 별도 DB를 사용한다.
- node scripts/m7-recovery.mjs는 전용 Cerium 자식 프로세스를 강제 종료하고 승계를 검사한다. node scripts/m7-worktrees.mjs는 격리된 Git 저장소에서 동시 구현과 충돌을 검사한다. 두 명령 모두 빌드 후 사용하며 모델 호출 없이 실행한다.
- request_reopen에 변경된 작업 ID 전체와 사유를 제공한다. 영향받은 작업과 의존 작업은 재검증한다. 확정 명세는 node scripts/export.mjs <DB> <actor> <session> <version> [대상 파일] [기존 SHA256]으로 내보낸다. 기본 경로는 실행 위치의 docs/PROJECT_SPEC.md다. 기존 파일을 교체하려면 검토한 파일의 SHA256을 지정한다.
- timeLimitSeconds를 지정하면 마감 후 결과 보고와 최종 종료를 허용하고 추가 작업을 제한한다. maxRetries는 작업별 반려 후 재제출 한도이며 기본 3회다. get_budget에서 세션 마감과 호출 사용량을 조회한다.
- convene에서 successor에 사전 승인된 상대 ID를 지정할 수 있다. 기본 임대는 300초다. heartbeat로 갱신하고 checkpoint에 진행 상황을 저장한다. 중단 시 get_context의 runtime과 예산, list_tasks, 실제 프로세스 종료, Git 변경을 대조한다. 종료 여부가 불확실하면 pause_session을 사용한다. 만료 후 승계 후보가 transfer_lead로 현재 epoch와 종료 증거를 제출한다. 운영자가 recover_task로 중단된 담당자의 예약을 인수한다. PAUSED는 운영자가 heartbeat 후 resume_session으로 재개한다. 종료 여부는 호출자가 확인한다.
- 실제 모델 비교는 node scripts/compare.mjs <새 실험명> <1~3 중 한 회차>로 진행한다. 회차별로 단독, 계층형, Build가 각각 한 번 실행되며 계정 사용량을 소비한다. Build는 제출된 소스를 정적으로 교차 검토한 뒤 실행 폴더에 inventory.mjs를 저장한다. 코드를 직접 확인한 뒤 node scripts/inventory-check.mjs <파일 경로>로 검증한다. 일반 Cerium 프로필의 임의 호출에는 비교 도구의 한도가 적용되지 않는다.
