# NetRadar — Multi-Device Network Traffic Analyzer

Real-time network traffic monitoring dashboard for individual laptops and college lab environments using a Python agent, Firebase Realtime Database, and React.

## Live Demo
🚀 **[Open NetRadar Live Demo](https://netradar-enaj.onrender.com)**

## Modes
- **Simulation Mode:** Preview live charts, protocols, and packet feeds without any local setup.
- **Cloud Lab Mode:** Connect multiple devices to a shared Room Code (e.g., `LAB-1`) via Firebase Realtime Database.
- **Local Live Mode:** Stream traffic directly from your machine via WebSocket.

## How to Connect Your Device (Cloud Lab Mode)
1. Install Python dependencies:
   ```bash
   pip install psutil
