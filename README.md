# LiveHer / 설치

캐릭터·스팟 작업 폴더를 기준으로 이미지와 영상을 만드는 화면입니다. 브라우저는 프론트를 열고, API는 백엔드가 받습니다.

## 필요한 것

- [Node.js LTS](https://nodejs.org/) (설치하면 `npm`도 같이 들어옵니다)
- Git, 또는 GitHub에서 ZIP으로 받기
- Face Swap의 자동 얼굴 마스크를 쓸 때만 [Python 3.8 이상](https://www.python.org/downloads/)

## 받기

```bash
git clone https://github.com/trineedle-vtuber/live_her_generation.git
cd live_her_generation
```

## 환경 파일

보안 상의 문제로 환경 파일은 담당자에게 직접 받는 식으로 운영합니다.

```env
PORT=3004
PROJECT_DRIVE_ROOT=G:\내 드라이브\내 폴더
```

## 서버와 화면

프로젝트 폴더에서 의존성을 설치하고 둘 다 켭니다.

```bash
npm install
npm --prefix backend install
npm --prefix frontend install
npm run dev
```

서버는 `http://localhost:3004`, 화면은 `http://localhost:5173` 입니다. 이 창은 켜 둔 채로 둡니다. 창을 닫으면 둘 다 꺼집니다.

나눠 켜려면 터미널을 두 개 씁니다.

```bash
cd backend
npm install
npm run dev
```

```bash
cd frontend
npm install
npm run dev
```
