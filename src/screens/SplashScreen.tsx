import React, { useEffect } from 'react';
import { Image, StatusBar, StyleSheet, View } from 'react-native';

type SplashScreenProps = {
  navigation: any;
};

export default function SplashScreen({ navigation }: SplashScreenProps) {
  useEffect(() => {
    const timer = setTimeout(() => {
      navigation.replace('Onboarding');
    }, 2000);

    return () => clearTimeout(timer);
  }, [navigation]);

  return (
    <View style={styles.container}>
      <StatusBar barStyle="dark-content" />

      <Image source={require('../../assets/top-deco.png')} style={styles.topRight} resizeMode="contain" />

      <View style={styles.center}>
        <Image source={require('../../assets/top-deco.png')} style={styles.waveLogo} resizeMode="contain" />
      </View>

      <Image source={require('../../assets/top-deco.png')} style={styles.bottomLeft} resizeMode="contain" />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    justifyContent: 'center',
    alignItems: 'center',
    position: 'relative',
  },
  center: {
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1,
  },
  waveLogo: {
    width: 200,
    height: 200,
    marginBottom: 5,
  },
  topRight: {
    position: 'absolute',
    width: 950,
    height: 950,
    top: -350,
    right: -460,
    transform: [{ rotate: '70deg' }, { scale: 0.9 }],
  },
  bottomLeft: {
    position: 'absolute',
    width: 600,
    height: 600,
    bottom: -250,
    left: -200,
    transform: [{ rotate: '50deg' }, { scale: 1 }],
  },
});