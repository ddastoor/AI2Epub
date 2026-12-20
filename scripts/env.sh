#!/usr/bin/env bash
# Source this file to put all AI-to-EPUB user-space toolchains on PATH:
#   source scripts/env.sh

export AI2EPUB_LOCAL_ROOT="${HOME}/.local"
export NODE_HOME="${AI2EPUB_LOCAL_ROOT}/node"
export JAVA_HOME="${AI2EPUB_LOCAL_ROOT}/jdk-21"
export EPUBCHECK_HOME="${AI2EPUB_LOCAL_ROOT}/epubcheck"
export ANDROID_HOME="${HOME}/Android/Sdk"
export ANDROID_SDK_ROOT="${ANDROID_HOME}"
export ANDROID_AVD_HOME="${HOME}/.android/avd"
export GRADLE_USER_HOME="${HOME}/.gradle"

export PATH="${NODE_HOME}/bin:${JAVA_HOME}/bin:${AI2EPUB_LOCAL_ROOT}/bin:${ANDROID_HOME}/cmdline-tools/latest/bin:${ANDROID_HOME}/platform-tools:${ANDROID_HOME}/emulator:${PATH}"
