export type OnboardItem = {
  id: string;
  title: string;
  description: string;
  image: number;
};

export const onboardData: OnboardItem[] = [
  {
    id: '1',
    title: 'WELCOME TO SWARAM',
    description: 'An offline assistant that converts Indian Sign Language and lip movements into Malayalam text to support communication for speech and hearing-impaired users.',
    image: require('../../assets/onboard1.png'),
  },
  {
    id: '2',
    title: 'REAL-TIME TRANSLATION',
    description: 'Detects sign gestures and lip movements instantly and translates them into meaningful Malayalam words in real time.',
    image: require('../../assets/onboard2.png'),
  },
  {
    id: '3',
    title: 'FAST & PRIVATE',
    description: 'Runs completely offline on your device, ensuring fast response, low latency, and full privacy without internet.',
    image: require('../../assets/onboard3.png'),
  },
];