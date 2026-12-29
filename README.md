# PeerFlow 0.1 · 2인 Review 프로토타입

두 참여자가 같은 목표로 독립 제안을 작성하고, 반박과 수정 근거를 주고받은 뒤 명세 한 버전을 확정하는 로컬 MCP 서버다. [프로젝트 요구사항](project.md)과 [개발 계획](DEVELOPMENT_PLAN.md)의 M0 연동 시험, M1 협업 지침, M2~M3의 Review 기능 일부를 구현했다.

## 바로 실행하기

이 PC의 `peerFlow` 폴더에서는 **`demo.cmd`를 더블클릭**한다. Git Worktree 두 개와 MCP 서버 두 개가 임시로 생성된다. 데모는 실제 모델을 호출하지 않으며 종료하면 자체 시험 폴더를 정리한다.

1. A가 재고 차감 계획을 제출한다. B에게는 공통 목표와 제출 상태만 보인다.
2. B가 독립 계획을 제출하면 두 초안이 공개된다. B가 동일 요청 ID를 재전송할 때의 오류를 지적한다.
3. A가 수정 명세를 제출한다. B의 해결 확인 전 확정 시도와 A의 자기 승인은 거부된다.
4. B가 재접속해 검토를 마치면 A가 명세 v1을 확정하고 Review 결과를 보고한다.

새 설치에는 Node.js 24.11 이상, pnpm 11, Git이 필요하다. 프로젝트 루트에서 다음을 실행한다.

```powershell
pnpm install --frozen-lockfile --ignore-scripts
pnpm run check
pnpm test
pnpm run demo
```

`pnpm test`는 먼저 TypeScript를 빌드한다. 소스 수정 후 데모 실행 없이 서버만 다시 빌드하려면 `pnpm run build`를 사용한다.

## 연결 확인

| 명령 | 검증 범위 |
|---|---|
| `pnpm test` | 상태 전이, 권한, 승인·버전, 만료, 중복 요청, 동시 쓰기, 재시작, 초안 노출 여부를 확인한다. |
| `pnpm run probe:clients` | 설치된 Codex와 Claude Code를 임시 설정으로 실행한다. Codex가 생성한 세션의 목표와 제출 건수를 Claude Code가 읽는다. 외부 MCP 허용 유무도 비교한다. |
| `pnpm run probe:cerium <소스경로>` | 공식 Cerium 0.25.0의 오케스트레이터와 테스트용 제공자로 승인 대기, 중단, 후속 호출을 재현한다. 해당 버전의 MCP 설정 변환 결과로 위 CLI 연결 시험도 수행한다. |
| `pnpm run config inventory` | 현재 경로에 맞춘 두 제공자용 MCP 등록 예시를 출력한다. 사용자 설정 파일에 쓰지 않는다. |

검증 환경은 Windows, Node.js 24.24.0, pnpm 11.25.0, Codex CLI 0.180.0, Claude Code 2.1.358, Cerium 0.25.0이다. 14개 자동 테스트가 통과했고 두 CLI가 각각 도구 15개를 인식했다. 실제 Cerium 데스크톱에서 로그인한 두 모델이 자율적으로 토론하는 시험은 남아 있다.

Cerium 소스 시험만 별도 체크아웃이 필요하다. 이 PC에서는 설치된 Cerium의 라이브러리를 읽는다. 다른 설치 경로를 사용할 경우 두 번째 인자에 `resources/app`의 절대 경로를 지정한다. 프로젝트 실행 자체에는 Cerium 소스가 필요 없다.

```powershell
git clone --depth 1 --branch v0.25.0 https://github.com/CeriumHQ/cerium.git ../cerium-0.25.0
pnpm run probe:cerium ../cerium-0.25.0
```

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
- `challenge` → `revise` → `resolve_challenge` → `approve` → `commit_spec` → `finalize`로 검토한다. 중대 이견이 없으면 반박·해결 단계를 생략할 수 있다. `get_context`의 `specVersion`으로 이전 명세를 읽는다. 새 버전 발행 시 전체 명세를 재검토한다.
- `get_budget`은 명세 버전 수와 `reserve_call`로 예약한 호출 수를 센다. 기본값은 2회와 8회다. Cerium이 PeerFlow를 통하지 않고 실행한 호출이나 실제 토큰 사용량은 통제하지 않는다.
- `report_blocker`는 현재 세션을 차단한다. 자동 재개와 권한 승계는 아직 지원하지 않는다. SQLite 재연결 시 기존 명세, 검토 이력, 미완료 상태를 다시 읽을 수 있다.
- 서버 인자에 고정한 참여자 ID는 같은 PC에서 프로세스를 직접 실행하거나 DB를 읽을 수 있는 사용자를 격리하지 않는다. 초안 비공개는 PeerFlow 도구 응답 범위에서 보장한다. 초안은 로컬 SQLite에 평문으로 보존된다. 알려진 일부 인증값 형식만 차단하므로 비밀정보는 입력하지 않는다.
- `COMPLETED`는 Review 완료를 뜻한다. Build의 실제 코드 작성·작업 예약·검증, 명세 파일 자동 반영, 장애 시 작업 재배정은 이후 개발 범위다.
