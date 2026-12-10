# Antigrid 현재 상태와 메인 PC 작업 목록

> 2026-09-27 Windows 작업 후속: 소스는 `antigrid/`에 복사되었고 확장·CHZZK 어댑터·LAN 직접 HTTPS 영상 릴레이가 구현되었다. 영상은 `192.168.0.3:18082`로 직접 전송하며 SSH는 서버 시작과 설정 파일 복사에만 사용한다. 설치 방법은 [antigrid/MAIN-PC.md](antigrid/MAIN-PC.md), 검증 결과와 남은 항목은 [antigrid/VERIFICATION.md](antigrid/VERIFICATION.md)를 참고한다. 아래는 최초 인계 기록이다.

작성일: 2026-09-26  
프로젝트 위치(현재 Linux PC): `/home/eruin/project/antigrid`

## 현재 상태

- Node.js 22 이상에서 실행하는 범용 HTTP/HLS 릴레이가 구현되어 있다. 요청이 들어올 때만 원본 manifest와 미디어를 가져오며 디코딩, 트랜스코딩, GPU 처리는 하지 않는다.
- `POST /api/session`으로 임시 HLS 재생 URL을 만들고, `DELETE /api/session/{id}`로 종료한다. `GET /debug/status`에서 세션·요청·전송량을 확인할 수 있다. 기본 주소는 `127.0.0.1:8080`이며 유휴 세션은 기본 30초 후 만료된다.
- 재생목록 내부 URL 재작성, 상대경로와 리다이렉트, Range 요청, 요청 중단 시 업스트림 취소, 외부 주소 검증과 리소스 크기 제한이 구현되어 있다. API 토큰과 허용 출처(CORS) 설정도 지원한다.
- 2026-09-26에 이 PC에서 `npm test` 실행 결과 **11개 테스트 모두 통과**했다. 테스트에는 로컬 HLS fixture와 `ffprobe`/`ffmpeg`를 통한 재생 확인이 포함된다.
- **CHZZK 전용 어댑터와 Chrome 확장 프로그램은 아직 없다.** 실제 CHZZK 재생 URL을 통한 재생, 토큰 만료, CDN 리다이렉트, LL-HLS 동작도 확인하지 못했다. 2026-09-23에는 서버에서 `api.chzzk.naver.com` 요청이 시간 초과되어 공개 라이브 URL을 확보하지 못했다.
- 이 디렉터리에는 Git 메타데이터(`.git`)가 보이지 않는다. 메인 PC로 옮길 때는 프로젝트 파일과 이 문서를 함께 복사하고, 버전 관리 방법을 정해야 한다.

## 메인 PC(Windows Chrome)에서 할 일

1. **원본 재생 동작 관찰**: CHZZK 라이브 페이지의 재생 전·중·종료 후 Chrome DevTools 네트워크 기록을 확인한다. HLS manifest와 세그먼트, grid/P2P 또는 WebRTC 연결, 별도 로컬 프로세스·루프백 연결을 구분한다. 특히 종료 후 업로드와 다운로드가 계속되는지 측정한다. URL의 서명값, 계정 쿠키, 토큰은 기록하거나 공유하지 않는다.
2. **실제 HLS URL 확보 및 릴레이 검증**: 우선 공개 라이브 채널에서 계정 쿠키 없이 유효한 HLS `media[].path`를 얻을 수 있는지 확인한다. 확보한 URL로 릴레이 세션을 만든 뒤 원본·중첩 manifest, 연속 영상/음성 세그먼트, CDN 리다이렉트와 `ffprobe`/`ffmpeg` 재생을 확인한다. URL 만료 시 새 URL과 새 세션이 필요한지도 확인한다. 서버에서 URL을 얻지 못하면 브라우저의 인증된 컨텍스트에서 임시 재생 URL을 전달하는 방안을 검토한다.
3. **원본 grid/P2P 시작 차단 방법 결정**: 릴레이 재생이 시작되기 전에 원본 플레이어의 grid/P2P 경로가 동작하지 않게 해야 한다. 페이지 플레이어 초기화 시점, 교체 가능한 컴포넌트, 차단할 네트워크 요청을 실측한 뒤 가장 좁은 방법을 선택한다. 화면을 덮는 방식만으로는 원본 전송이 멈추지 않을 수 있다.
4. **Chrome 확장 프로그램 구현**: CHZZK 페이지에서 릴레이 재생을 연결하고, 확장 프로그램의 background service worker가 세션 생성·삭제와 API 토큰을 담당하게 한다. 권한은 CHZZK 페이지와 비공개 릴레이 주소로 제한한다. 페이지나 content script에 API 토큰을 노출하지 않는다.
5. **브라우저 재생 경로 확인**: 실제 Chrome에서 영상·음성 재생, 화질 변경, URL 갱신을 확인한다. HLS 플레이어의 Media Source Extensions 사용 여부와 페이지 CSP, HTTPS 혼합 콘텐츠, 릴레이 CORS 설정을 함께 확인한다.
6. **종료 처리와 동시 검증**: 일시정지, 페이지 이동, 탭 닫기, 플레이어 오류, 확장 종료 때 재생 요청을 멈추고 세션을 삭제한다. Windows에서 CHZZK grid/P2P 업로드·다운로드가 0이 되는지, Linux의 `/debug/status`에서 활성 세션과 업스트림 요청이 0이 되는지 함께 확인한다.

## 완료 기준

일반 CHZZK 사이트의 로그인·채팅·탐색은 유지되고, 릴레이 경유 영상과 음성이 몇 분간 안정적으로 재생되며, 재생 종료 후 Windows의 원본 grid/P2P 전송과 Linux의 릴레이 미디어 전송이 모두 멈춰야 한다. 이 브라우저 측 완료 기준은 아직 검증되지 않았다.

## 참고

- 프로젝트 사용법과 API 계약: `README.md`
- CHZZK·Chrome 연동 상세 메모: `chzzk/README.md`
- 구현: `relay/`; 테스트: `test/relay.test.js`
- 로컬 실행: 프로젝트 폴더에서 `npm start`; 확인: `npm test`
- 메인 PC에서 HTTPS 페이지가 비공개 릴레이에 접속하려면 HTTPS 경로와 `RELAY_PUBLIC_BASE_URL`, `RELAY_API_TOKEN`, 필요한 경우 `RELAY_CORS_ORIGIN=https://chzzk.naver.com` 설정을 맞춘다. 릴레이를 공개 인터넷에 노출하지 않는다.
