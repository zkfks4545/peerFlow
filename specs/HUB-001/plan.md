# HUB-001 구현 계획
1. tests/hub.test.ts에서 임시 프로필과 두 작업 경로를 만든다. 설치 모듈 부재와 잘못된 설정의 거부를 먼저 확인한다.
2. scripts/hub-install.mjs와 cmd 진입점에서 환경 검사와 setup.mjs를 연결한다. 소유한 항목만 교체하고 파일별 원문 비교와 복구를 적용한다. 설치·재설치·수정·제거를 시험한다.
3. packages/mcp와 skills/peerflow에서 현재 작업 경로와 참여자 역할을 고정한다. stdio 연결 두 개에서 프로젝트 분리와 공유를 확인한다.
4. npm run check, npm test를 실행한 뒤 실제 설치하고 Hub와 새 대화에서 확인한다. 실패한 단계는 증거와 함께 기록한다.

검토 초점은 설정 충돌, 재설치 중복, 제거 시 사용자 변경 보존, 프로젝트 혼선, Claude 외부 MCP 범위다.
